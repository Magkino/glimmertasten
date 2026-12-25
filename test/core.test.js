'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMidiFile } = require('../js/midi-file.js');
const { createSession, barIndexAt, countInBeats, nextSpeed, LEAD_IN } = require('../js/practice.js');
const { SONGS } = require('../js/songs.js');
const { decodeMidiMessage, offsetOfCode, labelFor } = require('../js/input.js');

const chunk = (id, bytes) => [...Buffer.from(id), 0, 0, 0, bytes.length, ...bytes];
const END = [0, 0xff, 0x2f, 0];
const midiFile = (...tracks) =>
  new Uint8Array([
    ...chunk('MThd', [0, 1, 0, tracks.length, 0, 96]),
    ...tracks.flatMap((t) => chunk('MTrk', [...t, ...END])),
  ]).buffer;

test('reads notes, tempo changes, running status and velocity-0 note offs', () => {
  const tempo = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 96, 0xff, 0x51, 3, 0x0f, 0x42, 0x40]; // 120 then 60 bpm
  const right = [0, 0x90, 72, 127, 96, 72, 0, 0, 74, 90, 96, 74, 0];
  const left = [0, 0x91, 48, 90, 96, 0x81, 48, 0];
  const { notes } = parseMidiFile(midiFile(tempo, right, left));
  assert.deepEqual(
    notes.map((n) => [n.midi, n.hand, n.start, n.duration]),
    [[48, 'left', 0, 0.5], [72, 'right', 0, 0.5], [74, 'right', 0.5, 1]],
  );
  assert.equal(notes[1].velocity, 1);
});

test('builds the beat grid from the time signature and completes the last bar', () => {
  const waltz = [0, 0xff, 0x58, 4, 3, 2, 24, 8, 0, 0x90, 60, 90, 0x83, 0x00, 0x80, 60, 0]; // 4 beats of note
  const { beats } = parseMidiFile(midiFile(waltz));
  assert.deepEqual(beats.map((b) => [b.bar, b.beat]), [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]]);
  assert.deepEqual(beats.map((b) => b.time), [0, 0.5, 1, 1.5, 2, 2.5]);
});

test('splits a single track at middle C and ignores drums', () => {
  const track = [0, 0x90, 59, 90, 0, 0x90, 60, 90, 0, 0x99, 36, 90, 96, 0x80, 59, 0, 0, 0x80, 60, 0];
  const { notes } = parseMidiFile(midiFile(track));
  assert.deepEqual(notes.map((n) => [n.midi, n.hand]), [[59, 'left'], [60, 'right']]);
});

test('rejects files that are not MIDI, truncated or empty', () => {
  assert.throws(() => parseMidiFile(new Uint8Array(20).buffer), /keine MIDI-Datei/);
  const full = new Uint8Array(midiFile([0, 0x90, 60, 90, 96, 0x80, 60, 0]));
  assert.throws(() => parseMidiFile(full.slice(0, -5).buffer), /unvollständig/);
  assert.throws(() => parseMidiFile(midiFile([])), /keine Klaviernoten/);
});

const NOTES = [
  { midi: 48, hand: 'left', start: 0, duration: 1 },
  { midi: 72, hand: 'right', start: 0, duration: 0.5 },
  { midi: 74, hand: 'right', start: 1, duration: 0.5 },
  { midi: 76, hand: 'right', start: 2, duration: 0.5 },
];
const BEATS = [0, 1, 2, 3].map((i) => ({ time: i, bar: Math.floor(i / 2), beat: i % 2 }));
const session = (mode, hand = 'right') => createSession(NOTES, { mode, hand, beats: BEATS });

test('wait mode stops at each note until the right key is pressed', () => {
  const run = session('wait');
  run.advance(10);
  assert.equal(run.time, 0);
  assert.equal(run.waiting, true);
  assert.equal(run.press(71), null);
  run.advance(1);
  assert.equal(run.time, 0);
  assert.equal(run.press(72).note.midi, 72);
  run.advance(10);
  assert.equal(run.time, 1);
  assert.deepEqual(run.dueNotes().map((n) => n.midi), [74]);
});

test('the hand that is not practised is played by the app', () => {
  const run = session('wait');
  assert.deepEqual(run.advance(LEAD_IN).started.map((n) => n.midi), [48]);
  run.press(72);
  assert.deepEqual(run.advance(1).ended.map((n) => n.midi), [48]);
});

test('wait mode accepts a slightly early key but not a far too early one', () => {
  const run = session('wait');
  assert.equal(run.press(72), null);
  run.advance(LEAD_IN - 0.1);
  assert.equal(run.press(72).note.midi, 72);
  run.advance(0.5);
  assert.equal(run.waiting, false);
});

test('play mode grades the timing and counts unplayed notes as missed', () => {
  const run = session('play');
  run.advance(LEAD_IN);
  assert.equal(run.press(72, 0.03).grade, 'perfect');
  assert.equal(run.press(74, 0.9).grade, 'good');
  assert.equal(run.combo, 2);
  const { missed } = run.advance(3);
  assert.deepEqual(missed.map((n) => n.midi), [76]);
  assert.equal(run.combo, 0);
  const summary = run.summary();
  assert.deepEqual(
    [summary.perfect, summary.good, summary.missed, summary.total, summary.wrong],
    [1, 1, 1, 3, 0],
  );
  assert.equal(summary.accuracy, 0.6);
  assert.ok(Math.abs(summary.meanOffset + 0.035) < 1e-9);
  assert.equal(summary.weakestBar, 1);
});

test('timing windows are measured in real time at any tempo', () => {
  const run = session('play');
  assert.equal(run.press(72, 0.1, 0.5).grade, 'late'); // 0.1 song seconds is 200 ms at half speed
  assert.equal(run.press(74, 1.2, 0.5), null); // 400 ms
  assert.equal(run.press(76, 1.9, 1).grade, 'good');
});

test('a summary up to a loop end leaves later notes out', () => {
  const run = session('play');
  run.advance(LEAD_IN);
  run.press(72, 0);
  assert.equal(run.summary(1).total, 1);
  assert.equal(run.summary(1).accuracy, 1);
});

test('seeking starts a new score unless the earlier notes are kept', () => {
  const run = session('play');
  run.advance(LEAD_IN);
  run.press(72, 0);
  run.press(60);
  run.seek(1, 1, true);
  assert.deepEqual([run.summary(1).perfect, run.summary(1).wrong], [1, 1]);
  run.seek(1, 1);
  assert.deepEqual([run.summary(1).total, run.summary(1).wrong], [0, 0]);
  run.restart();
  run.advance(10);
  assert.equal(run.summary().total, 3);
});

test('finds bars and counts in one bar at the local beat length', () => {
  assert.equal(barIndexAt([0, 2], -1), 0);
  assert.equal(barIndexAt([0, 2], 2), 1);
  assert.deepEqual(countInBeats(BEATS, 2), [{ time: 0, beat: 0 }, { time: 1, beat: 1 }]);
});

test('the tempo trainer speeds up after clean runs and slows down after rough ones', () => {
  assert.equal(nextSpeed(0.6, { total: 10, wrong: 0, accuracy: 0.9 }), 0.65);
  assert.equal(nextSpeed(0.6, { total: 10, wrong: 5, accuracy: 0.9 }), 0.6);
  assert.equal(nextSpeed(0.6, { total: 10, wrong: 0, accuracy: 0.4 }), 0.55);
  assert.equal(nextSpeed(1.25, { total: 10, wrong: 0, accuracy: 1 }), 1.25);
  assert.equal(nextSpeed(0.25, { total: 10, wrong: 0, accuracy: 0 }), 0.25);
});

test('built-in pieces fit on the computer keyboard and can be finished', () => {
  for (const song of SONGS) {
    const run = createSession(song.notes, { mode: 'wait', hand: 'both', beats: song.beats });
    for (let step = 0; step < 2000 && !run.finished; step++) {
      run.advance(0.1);
      for (const note of run.dueNotes()) run.press(note.midi);
    }
    assert.equal(run.summary().perfect, song.notes.length, song.title);
    assert.ok(song.notes.every((n) => n.midi >= 48 && n.midi <= 77), song.title);
    for (const hand of ['left', 'right']) {
      const end = Math.max(...song.notes.filter((n) => n.hand === hand).map((n) => n.start + n.duration));
      assert.ok(run.duration - end < 1, `${song.title}: ${hand} hand ends early`);
    }
  }
  assert.deepEqual(SONGS.map((s) => s.beats.length), [32, 48]);
});

test('MIDI messages are decoded', () => {
  assert.deepEqual(decodeMidiMessage([0x93, 60, 127]), { type: 'on', midi: 60, velocity: 1 });
  assert.deepEqual(decodeMidiMessage([0x90, 60, 0]), { type: 'off', midi: 60 });
  assert.deepEqual(decodeMidiMessage([0x80, 60, 40]), { type: 'off', midi: 60 });
  assert.deepEqual(decodeMidiMessage([0xb0, 64, 127]), { type: 'sustain', down: true });
  assert.equal(decodeMidiMessage([0xf8]), null);
});

test('computer keys map to notes and carry German labels', () => {
  assert.equal(offsetOfCode('KeyZ'), 0);
  assert.equal(offsetOfCode('KeyQ'), 12);
  assert.equal(offsetOfCode('BracketRight'), 31);
  assert.equal(offsetOfCode('KeyA'), null);
  assert.equal(labelFor(48, 'left', 48), 'Y');
  assert.equal(labelFor(69, 'right', 48), 'Z');
  assert.equal(labelFor(63, 'left', 48), 'Ö');
  assert.equal(labelFor(77, 'right', 48), 'Ü');
  assert.equal(labelFor(79, 'right', 48), '+');
  assert.equal(labelFor(60, 'left', 48), ',');
  assert.equal(labelFor(60, 'right', 48), 'Q');
  assert.equal(labelFor(90, 'right', 48), '');
});
