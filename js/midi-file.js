// Standard MIDI File reader: turns a .mid file into a song the trainer can play.
(function (root) {
  'use strict';

  const DRUM_CHANNEL = 9;
  const LOWEST_PIANO_KEY = 21;
  const HIGHEST_PIANO_KEY = 108;
  const MIDDLE_C = 60;
  const DEFAULT_MICROS_PER_QUARTER = 500000;
  const MAX_BEATS = 20000;

  function parseMidiFile(buffer) {
    const bytes = new Uint8Array(buffer);
    let pos = 0;

    function readByte() {
      if (pos >= bytes.length) throw new Error('MIDI-Datei ist unvollständig.');
      return bytes[pos++];
    }
    function readUint(size) {
      let value = 0;
      for (let i = 0; i < size; i++) value = value * 256 + readByte();
      return value;
    }
    function readVarLength() {
      let value = 0;
      for (let i = 0; i < 4; i++) {
        const byte = readByte();
        value = value * 128 + (byte & 0x7f);
        if (!(byte & 0x80)) return value;
      }
      throw new Error('MIDI-Datei enthält eine ungültige Längenangabe.');
    }
    function readChunkId() {
      return String.fromCharCode(readByte(), readByte(), readByte(), readByte());
    }

    if (bytes.length < 14 || readChunkId() !== 'MThd') throw new Error('Das ist keine MIDI-Datei.');
    const headerLength = readUint(4);
    const headerEnd = pos + headerLength;
    readUint(2); // format: 0 and 1 are read the same way
    const trackCount = readUint(2);
    const division = readUint(2);
    if (division === 0 || division & 0x8000) throw new Error('Dieses MIDI-Zeitformat wird nicht unterstützt.');
    pos = headerEnd;

    const tempos = [];
    const signatures = [];
    const tracks = [];

    while (tracks.length < trackCount && pos < bytes.length) {
      const id = readChunkId();
      const length = readUint(4);
      const end = pos + length;
      if (end > bytes.length) throw new Error('MIDI-Datei ist unvollständig.');
      if (id !== 'MTrk') {
        pos = end;
        continue;
      }

      const notes = [];
      const open = new Map();
      let tick = 0;
      let runningStatus = 0;

      const closeNote = (key, offTick) => {
        const starts = open.get(key);
        if (!starts || starts.length === 0) return;
        const { startTick, velocity } = starts.shift();
        notes.push({ midi: key % 128, startTick, endTick: offTick, velocity });
      };

      while (pos < end) {
        tick += readVarLength();
        let status = bytes[pos];
        if (status & 0x80) pos++;
        else status = runningStatus;

        if (status === 0xff) {
          const type = readByte();
          const metaLength = readVarLength();
          const next = pos + metaLength;
          if (type === 0x51 && metaLength === 3) tempos.push({ tick, microsPerQuarter: readUint(3) });
          if (type === 0x58 && metaLength === 4) {
            const numerator = readByte();
            const denominator = 2 ** readByte();
            if (numerator > 0 && denominator <= 32) signatures.push({ tick, numerator, denominator });
          }
          pos = next;
          runningStatus = 0;
        } else if (status === 0xf0 || status === 0xf7) {
          const sysexLength = readVarLength();
          pos += sysexLength;
          runningStatus = 0;
        } else if (status >= 0x80 && status < 0xf0) {
          runningStatus = status;
          const kind = status & 0xf0;
          const channel = status & 0x0f;
          const first = readByte();
          const second = kind === 0xc0 || kind === 0xd0 ? 0 : readByte();
          if (channel === DRUM_CHANNEL) continue;
          const key = channel * 128 + first;
          if (kind === 0x90 && second > 0) {
            if (!open.has(key)) open.set(key, []);
            open.get(key).push({ startTick: tick, velocity: second / 127 });
          } else if (kind === 0x80 || kind === 0x90) {
            closeNote(key, tick);
          }
        } else {
          throw new Error('MIDI-Datei enthält ein unbekanntes Ereignis.');
        }
      }

      for (const [key, starts] of open) {
        while (starts.length) closeNote(key, tick);
      }
      tracks.push(notes.filter((n) => n.midi >= LOWEST_PIANO_KEY && n.midi <= HIGHEST_PIANO_KEY));
      pos = end;
    }

    const toSeconds = tickConverter(tempos, division);
    const lastTick = tracks.flat().reduce((max, n) => Math.max(max, n.endTick), 0);
    const notes = assignHands(tracks.filter((t) => t.length > 0))
      .map((n) => {
        const start = toSeconds(n.startTick);
        const duration = Math.max(0.05, toSeconds(n.endTick) - start);
        return { midi: n.midi, hand: n.hand, velocity: n.velocity, start, duration };
      })
      .sort((a, b) => a.start - b.start || a.midi - b.midi);

    if (notes.length === 0) throw new Error('Die MIDI-Datei enthält keine Klaviernoten.');
    return { notes, beats: beatGrid(signatures, division, lastTick).map((b) => ({ ...b, time: toSeconds(b.tick) })) };
  }

  // Every metronome beat up to the end of the last bar; `beat` 0 starts a bar.
  function beatGrid(signatures, ticksPerQuarter, lastTick) {
    const changes = [...signatures].sort((a, b) => a.tick - b.tick);
    const beats = [];
    let signature = { numerator: 4, denominator: 4 };
    let tick = 0;
    let bar = 0;
    let beat = 0;
    while (tick < lastTick || beat !== 0) {
      while (changes.length && changes[0].tick <= tick) {
        signature = changes.shift();
        if (beat !== 0) bar++;
        beat = 0;
      }
      if (beats.length >= MAX_BEATS) throw new Error('MIDI-Datei ist zu lang.');
      beats.push({ tick, bar, beat });
      tick += (ticksPerQuarter * 4) / signature.denominator;
      beat++;
      if (beat >= signature.numerator) {
        beat = 0;
        bar++;
      }
    }
    return beats;
  }

  function tickConverter(tempos, ticksPerQuarter) {
    const segments = [{ tick: 0, seconds: 0, microsPerQuarter: DEFAULT_MICROS_PER_QUARTER }];
    for (const tempo of [...tempos].sort((a, b) => a.tick - b.tick)) {
      const last = segments[segments.length - 1];
      const seconds = last.seconds + ((tempo.tick - last.tick) * last.microsPerQuarter) / ticksPerQuarter / 1e6;
      segments.push({ tick: tempo.tick, seconds, microsPerQuarter: tempo.microsPerQuarter });
    }
    return (tick) => {
      let segment = segments[0];
      for (const candidate of segments) {
        if (candidate.tick > tick) break;
        segment = candidate;
      }
      return segment.seconds + ((tick - segment.tick) * segment.microsPerQuarter) / ticksPerQuarter / 1e6;
    };
  }

  // Piano files usually keep one hand per track. Anything else is split at middle C.
  function assignHands(tracks) {
    if (tracks.length === 2) {
      const average = (t) => t.reduce((sum, n) => sum + n.midi, 0) / t.length;
      const [low, high] = [...tracks].sort((a, b) => average(a) - average(b));
      return [...low.map((n) => ({ ...n, hand: 'left' })), ...high.map((n) => ({ ...n, hand: 'right' }))];
    }
    return tracks.flat().map((n) => ({ ...n, hand: n.midi < MIDDLE_C ? 'left' : 'right' }));
  }

  const api = { parseMidiFile };
  if (typeof module !== 'undefined') module.exports = api;
  else root.MidiFile = api;
})(this);
