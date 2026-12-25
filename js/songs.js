// Built-in practice pieces, written for this app. Both stay within C3–F5 so that
// the computer keyboard can play them with both hands without shifting octaves.
(function (root) {
  'use strict';

  const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  function midiFromName(name) {
    const match = /^([A-G])(#?)(\d)$/.exec(name);
    if (!match) throw new Error(`Unbekannte Note: ${name}`);
    return (Number(match[3]) + 1) * 12 + SEMITONES[match[1]] + (match[2] ? 1 : 0);
  }

  // Score syntax: "C4:1" is a note with its length in beats, "[C4 E4]:2" a chord, "R:1" a rest.
  function parseHand(score, hand, secondsPerBeat, velocity) {
    const notes = [];
    let beat = 0;
    for (const [, chord, single, length] of score.matchAll(/(?:\[([^\]]+)\]|([A-GR][#\d]*)):([\d.]+)/g)) {
      const beats = Number(length);
      const names = chord ? chord.split(' ') : [single];
      for (const name of names) {
        if (name === 'R') continue;
        notes.push({
          midi: midiFromName(name),
          hand,
          velocity,
          start: beat * secondsPerBeat,
          duration: beats * secondsPerBeat * 0.92,
        });
      }
      beat += beats;
    }
    return notes;
  }

  function buildSong({ id, title, bpm, beatsPerBar, right, left }) {
    const secondsPerBeat = 60 / bpm;
    // The melody is struck a little harder than the accompaniment.
    const notes = [...parseHand(right, 'right', secondsPerBeat, 0.72), ...parseHand(left, 'left', secondsPerBeat, 0.45)];
    notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    const end = notes.reduce((max, n) => Math.max(max, n.start + n.duration), 0);
    const barCount = Math.ceil(end / (beatsPerBar * secondsPerBeat));
    const beats = Array.from({ length: barCount * beatsPerBar }, (_, i) => ({
      time: i * secondsPerBeat,
      bar: Math.floor(i / beatsPerBar),
      beat: i % beatsPerBar,
    }));
    return { id, title, notes, beats };
  }

  const warmUp = buildSong({
    id: 'warmup',
    title: 'Aufwärmen (leicht)',
    bpm: 72,
    beatsPerBar: 4,
    right: `C4:1 D4:1 E4:1 F4:1  G4:2 E4:2  F4:1 E4:1 D4:1 C4:1  D4:4
            E4:1 F4:1 G4:1 E4:1  A4:2 G4:2  F4:1 D4:1 E4:1 D4:1  C4:4`,
    left: `C3:4  C3:4  F3:4  G3:4  C3:4  F3:4  G3:4  C3:4`,
  });

  const rainWaltz = buildSong({
    id: 'rain-waltz',
    title: 'Regenwalzer (mittel)',
    bpm: 100,
    beatsPerBar: 3,
    right: `E5:2 C5:1  A4:2 C5:1  G4:2 E5:1  D5:3
            C5:1 B4:1 A4:1  F5:2 C5:1  B4:1 G#4:1 B4:1  A4:3
            A4:1 C5:1 E5:1  F5:2 E5:1  E5:1 D5:1 C5:1  D5:2 B4:1
            C5:2 A4:1  D5:1 F5:1 D5:1  E5:1 D5:1 B4:1  A4:3`,
    left: `A3:1 [C4 E4]:1 [C4 E4]:1  F3:1 [A3 C4]:1 [A3 C4]:1  C3:1 [E3 G3]:1 [E3 G3]:1  G3:1 [B3 D4]:1 [B3 D4]:1
           A3:1 [C4 E4]:1 [C4 E4]:1  F3:1 [A3 C4]:1 [A3 C4]:1  E3:1 [G#3 B3]:1 [G#3 B3]:1  A3:1 [C4 E4]:1 [C4 E4]:1
           A3:1 [C4 E4]:1 [C4 E4]:1  F3:1 [A3 C4]:1 [A3 C4]:1  C3:1 [E3 G3]:1 [E3 G3]:1  G3:1 [B3 D4]:1 [B3 D4]:1
           A3:1 [C4 E4]:1 [C4 E4]:1  D3:1 [F3 A3]:1 [F3 A3]:1  E3:1 [G#3 B3]:1 [G#3 B3]:1  A3:1 [C4 E4]:2`,
  });

  const api = { SONGS: [warmUp, rainWaltz], midiFromName };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Songs = api;
})(this);
