// Everything around the transcription network that needs no browser: cutting audio into segments,
// reading notes out of the network's per-key curves and estimating a tempo.
// The first two are ports of piano_transcription_inference (Copyright (c) 2026 Qiuqiang Kong, MIT,
// notice in CREDITS.md) and must stay faithful to it.
(function (root) {
  'use strict';

  const SAMPLE_RATE = 16000;
  const SEGMENT_SAMPLES = SAMPLE_RATE * 10;
  const FRAMES_PER_SECOND = 100;
  const KEYS = 88;
  const LOWEST_KEY = 21;
  const MIDDLE_C = 60;
  const ONSET_THRESHOLD = 0.3;
  const OFFSET_THRESHOLD = 0.3;
  const FRAME_THRESHOLD = 0.1;
  const MAX_NOTE_FRAMES = 600;
  const BEATS_PER_BAR = 4;
  // Notes starting this close together are one chord.
  const CHORD_SPREAD = 0.05;
  // Anything shorter draws as a flat line that reads like a glitch, not a key to press.
  const SHORTEST_HELD = 0.15;
  // A blip this short, an octave, twelfth, two octaves or more above a note struck with it, is that
  // note's overtone rather than a key.
  const BLIP = 0.1;
  const OVERTONES = [12, 19, 24, 28];

  // Ten-second windows that overlap by half; the end is padded with silence.
  function enframe(audio) {
    const length = Math.max(1, Math.ceil(audio.length / SEGMENT_SAMPLES)) * SEGMENT_SAMPLES;
    const padded = new Float32Array(length);
    padded.set(audio);
    const segments = [];
    for (let start = 0; start + SEGMENT_SAMPLES <= length; start += SEGMENT_SAMPLES / 2) {
      segments.push(padded.slice(start, start + SEGMENT_SAMPLES));
    }
    return segments;
  }

  // Joins the curves of the windows, taking the middle of each where the network saw context on both sides.
  function deframe(chunks) {
    if (chunks.length === 1) return chunks[0];
    // Each window has one frame more than its length suggests; it is dropped.
    const frames = chunks[0].length / KEYS - 1;
    const parts = chunks.map((chunk, i) => {
      const from = i === 0 ? 0 : frames / 4;
      const to = i === chunks.length - 1 ? frames : (frames * 3) / 4;
      return chunk.subarray(from * KEYS, to * KEYS);
    });
    const joined = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      joined.set(part, offset);
      offset += part.length;
    }
    return joined;
  }

  // Frames where a curve peaks above the threshold, each with the peak's position between frames.
  function peaks(roll, key, threshold, neighbour) {
    const at = (n) => roll[n * KEYS + key];
    const found = new Map();
    for (let n = neighbour; n < roll.length / KEYS - neighbour; n++) {
      if (!(at(n) > threshold)) continue;
      let monotonic = true;
      for (let i = 0; i < neighbour; i++) {
        if (at(n - i) < at(n - i - 1) || at(n + i) < at(n + i + 1)) monotonic = false;
      }
      if (!monotonic) continue;
      const before = at(n - 1);
      const after = at(n + 1);
      const slope = before > after ? at(n) - after : at(n) - before;
      found.set(n, (after - before) / slope / 2);
    }
    return found;
  }

  // A note starts at an onset peak and ends when the key falls silent or at an offset peak.
  function notesOfKey(rolls, key) {
    const onsets = peaks(rolls.reg_onset_output, key, ONSET_THRESHOLD, 2);
    const offsets = peaks(rolls.reg_offset_output, key, OFFSET_THRESHOLD, 4);
    const frames = rolls.frame_output.length / KEYS;
    const notes = [];
    let start = null;
    let silent = null;
    let released = null;

    const close = (end, shift) => {
      notes.push({
        midi: LOWEST_KEY + key,
        onset: (start + onsets.get(start)) / FRAMES_PER_SECOND,
        offset: (end + shift) / FRAMES_PER_SECOND,
        velocity: rolls.velocity_output[start * KEYS + key],
      });
      start = null;
      silent = null;
      released = null;
    };

    for (let i = 0; i < frames; i++) {
      if (onsets.has(i)) {
        if (start !== null) close(i - 1, 0);
        start = i;
      }
      if (start === null || i <= start) continue;
      if (rolls.frame_output[i * KEYS + key] <= FRAME_THRESHOLD && silent === null) silent = i;
      if (offsets.has(i) && released === null) released = i;
      if (silent !== null) {
        const end = released !== null && released - start > silent - released ? released : silent;
        close(end, offsets.get(end) ?? 0);
      }
      if (start !== null && (i - start >= MAX_NOTE_FRAMES || i === frames - 1)) close(i, offsets.get(i) ?? 0);
    }
    return notes;
  }

  // rolls: the network's four outputs, each frames x 88 values in one array.
  function decodeNotes(rolls) {
    const notes = [];
    for (let key = 0; key < KEYS; key++) notes.push(...notesOfKey(rolls, key));
    return notes.sort((a, b) => a.onset - b.onset || a.midi - b.midi);
  }

  // Seconds per beat, from how regularly the notes start. Tempos around 100 bpm are preferred,
  // because a pulse and its half or double explain the onsets almost equally well.
  function beatSeconds(onsets) {
    const envelope = new Float32Array(Math.ceil(onsets[onsets.length - 1] * FRAMES_PER_SECOND) + 3);
    for (const onset of onsets) {
      const frame = Math.round(onset * FRAMES_PER_SECOND);
      for (let spread = -2; spread <= 2; spread++) {
        if (frame + spread >= 0) envelope[frame + spread] += 3 - Math.abs(spread);
      }
    }
    const score = (lag) => {
      let sum = 0;
      for (let i = lag; i < envelope.length; i++) sum += envelope[i] * envelope[i - lag];
      return sum * Math.exp(-0.5 * (Math.log2(lag / 60) / 0.7) ** 2);
    };
    let best = 60;
    let bestScore = 0;
    // 33 to 100 frames per beat: 180 down to 60 bpm.
    for (let lag = 33; lag <= 100; lag++) {
      const value = score(lag);
      if (value > bestScore) {
        best = lag;
        bestScore = value;
      }
    }
    return best / FRAMES_PER_SECOND;
  }

  // The network hears how long a string rings. With the pedal down that is far longer than the key is
  // held, and letting go of a key under the pedal is inaudible. So a key counts as held only until the
  // same hand plays again, or the same key is struck again.
  function heldSeconds(note, notes, index) {
    const longest = Math.max(note.ring, SHORTEST_HELD);
    for (let i = index + 1; i < notes.length; i++) {
      const gap = notes[i].start - note.start;
      if (gap >= longest) break;
      if (notes[i].midi === note.midi) return gap;
      if (notes[i].hand === note.hand && gap >= SHORTEST_HELD) return gap;
    }
    return longest;
  }

  function isOvertoneBlip(note, detected) {
    return note.offset - note.onset < BLIP && detected.some((other) =>
      OVERTONES.includes(note.midi - other.midi) && Math.abs(other.onset - note.onset) <= CHORD_SPREAD);
  }

  // The app's piece format. Audio has no bar lines, so they are an estimate: a steady 4/4 grid
  // that starts with the first note.
  function toPiece(detected) {
    if (detected.length === 0) throw new Error('Keine Klaviertöne erkannt.');
    const played = detected.filter((note) => !isOvertoneBlip(note, detected));
    const first = played[0].onset;
    const notes = played.map((note) => ({
      midi: note.midi,
      hand: note.midi < MIDDLE_C ? 'left' : 'right',
      velocity: Math.min(1, Math.max(0.05, note.velocity)),
      start: note.onset - first,
      ring: note.offset - note.onset,
    }));
    for (const [i, note] of notes.entries()) {
      note.duration = heldSeconds(note, notes, i);
      // The sound must not stop while the key is still shown as held.
      note.ring = Math.max(note.ring, note.duration);
    }
    const beat = beatSeconds(notes.map((note) => note.start));
    const end = notes.reduce((max, note) => Math.max(max, note.start + note.ring), 0);
    const count = Math.ceil(end / beat / BEATS_PER_BAR) * BEATS_PER_BAR;
    const beats = Array.from({ length: count }, (_, i) => ({
      time: i * beat,
      bar: Math.floor(i / BEATS_PER_BAR),
      beat: i % BEATS_PER_BAR,
    }));
    return { notes, beats };
  }

  const api = { SAMPLE_RATE, enframe, deframe, decodeNotes, toPiece };
  if (typeof module !== 'undefined') module.exports = api;
  else root.TranscribeCore = api;
})(this);
