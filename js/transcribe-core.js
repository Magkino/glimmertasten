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
  const HIGHEST_KEY = LOWEST_KEY + KEYS - 1;
  const MOST_BEATS_PER_BAR = 4;
  const THREE_TIME_MARGIN = 1.2;
  // How much a beat tracker resists changing its tempo from one beat to the next.
  const TEMPO_STIFFNESS = 100;
  // A note this close to a beat is played on it.
  const ON_THE_BEAT = 0.07;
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

  // How strongly something starts in every analysis frame. Bass notes carry the pulse more than the
  // figures above them, so they weigh double.
  function onsetStrength(notes) {
    const envelope = new Float32Array(Math.ceil(notes[notes.length - 1].start * FRAMES_PER_SECOND) + 3);
    for (const { start, midi } of notes) {
      const frame = Math.round(start * FRAMES_PER_SECOND);
      for (let spread = -2; spread <= 2; spread++) {
        if (frame + spread >= 0) envelope[frame + spread] += (3 - Math.abs(spread)) * (midi < MIDDLE_C ? 2 : 1);
      }
    }
    return envelope;
  }

  // Frames per beat, from how regularly the notes start. Tempos around 100 bpm are preferred,
  // because a pulse and its half or double explain the onsets almost equally well.
  function beatPeriod(envelope) {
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
    return best;
  }

  // The frames of one beat after another, about `period` apart and on note starts where there are
  // any, so the beat follows the player instead of drifting away from them.
  // (D. Ellis, "Beat Tracking by Dynamic Programming", 2007)
  function trackBeats(envelope, period) {
    const mean = envelope.reduce((sum, value) => sum + value, 0) / envelope.length;
    const deviation = Math.sqrt(envelope.reduce((sum, value) => sum + (value - mean) ** 2, 0) / envelope.length);
    const score = new Float64Array(envelope.length);
    const previous = new Int32Array(envelope.length).fill(-1);
    for (let i = 0; i < envelope.length; i++) {
      let best = 0;
      for (let j = Math.max(0, i - 2 * period); j <= i - Math.round(period / 2); j++) {
        const value = score[j] - TEMPO_STIFFNESS * Math.log((i - j) / period) ** 2;
        if (value > best) {
          best = value;
          previous[i] = j;
        }
      }
      score[i] = envelope[i] / deviation + best;
    }
    let last = envelope.length - 1;
    for (let i = Math.max(0, envelope.length - period); i < envelope.length; i++) {
      if (score[i] > score[last]) last = i;
    }
    const beats = [];
    for (let i = last; i >= 0; i = previous[i]) beats.push(i);
    return beats.reverse();
  }

  // Three or four beats to the bar, and which of the first beats is the "one": the choice whose
  // downbeats stand out most. Four is the more common, so three has to be clearly better.
  function findMeter(accents) {
    const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const overall = mean(accents);
    const strongest = (beatsPerBar) => {
      let found = { beatsPerBar, phase: 0, contrast: 0 };
      for (let phase = 0; phase < beatsPerBar; phase++) {
        const contrast = mean(accents.filter((_, i) => i % beatsPerBar === phase)) - overall;
        if (contrast > found.contrast) found = { beatsPerBar, phase, contrast };
      }
      return found;
    };
    const three = strongest(3);
    const four = strongest(4);
    return three.contrast > four.contrast * THREE_TIME_MARGIN ? three : four;
  }

  // Audio has no bar lines, so they are an estimate from the notes, which start at 0. Returns the beats
  // and the time, 0 or earlier, at which the first bar begins: before the first note if that is a pickup.
  function barGrid(notes) {
    const envelope = onsetStrength(notes);
    const period = beatPeriod(envelope);
    const step = period / FRAMES_PER_SECOND;
    const times = trackBeats(envelope, period).map((frame) => frame / FRAMES_PER_SECOND);
    // The first bar may begin up to a bar before the first note.
    while (times[0] > -MOST_BEATS_PER_BAR * step) times.unshift(times[0] - step);

    const opening = times.findIndex((time) => time >= -step / 2);
    // The "one" is where the bass reaches lowest.
    const accents = times.slice(opening).map((time) => notes.reduce(
      (accent, note) => (Math.abs(note.start - time) <= ON_THE_BEAT ? Math.max(accent, HIGHEST_KEY + 1 - note.midi) : accent),
      0,
    ));
    const { beatsPerBar, phase } = findMeter(accents);
    const first = opening + phase - (phase ? beatsPerBar : 0);
    const origin = Math.min(times[first], 0);

    const grid = times.slice(first).map((time) => time - origin);
    grid[0] = 0;
    const end = notes.reduce((max, note) => Math.max(max, note.start + note.ring), 0) - origin;
    while (grid[grid.length - 1] + step < end || grid.length % beatsPerBar) grid.push(grid[grid.length - 1] + step);
    const beats = grid.map((time, i) => ({ time, bar: Math.floor(i / beatsPerBar), beat: i % beatsPerBar }));
    return { beats, origin };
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

  // The app's piece format.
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
    const { beats, origin } = barGrid(notes);
    for (const note of notes) note.start -= origin;
    return { notes, beats };
  }

  const api = { SAMPLE_RATE, enframe, deframe, decodeNotes, toPiece };
  if (typeof module !== 'undefined') module.exports = api;
  else root.TranscribeCore = api;
})(this);
