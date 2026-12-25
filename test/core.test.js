'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseMidiFile } = require('../js/midi-file.js');
const { createSession, barIndexAt, countInBeats, nextSpeed, LEAD_IN } = require('../js/practice.js');
const { SONGS } = require('../js/songs.js');
const { decodeMidiMessage, offsetOfCode, labelFor } = require('../js/input.js');
const { SAMPLE_RATE, enframe, deframe, decodeNotes, toPiece } = require('../js/transcribe-core.js');
const { createSynth, toLayers, pickRecording } = require('../js/synth.js');
const { INSTRUMENTS } = require('../js/instruments.js');
const { runNetwork } = require('../js/transcribe.js');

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

test('audio is cut into ten second windows that overlap by half', () => {
  assert.equal(enframe(new Float32Array(3 * SAMPLE_RATE)).length, 1);
  const segments = enframe(new Float32Array(25 * SAMPLE_RATE));
  assert.equal(segments.length, 5);
  assert.ok(segments.every((segment) => segment.length === 10 * SAMPLE_RATE));
});

test('windows are joined from their middles', () => {
  const chunks = [1, 2, 3].map((value) => new Float32Array(1001 * 88).fill(value));
  const joined = deframe(chunks);
  assert.equal(joined.length, 2000 * 88);
  const frame = (n) => joined[n * 88];
  assert.deepEqual([frame(749), frame(750), frame(1249), frame(1250), frame(1999)], [1, 2, 2, 3, 3]);
});

test('an onset peak with a sounding frame becomes one note', () => {
  const roll = () => new Float32Array(200 * 88);
  const rolls = {
    reg_onset_output: roll(), reg_offset_output: roll(), frame_output: roll(), velocity_output: roll(),
  };
  const middleC = 60 - 21;
  [0.2, 0.6, 0.9, 0.6, 0.2].forEach((value, i) => { rolls.reg_onset_output[(48 + i) * 88 + middleC] = value; });
  for (let n = 50; n <= 100; n++) rolls.frame_output[n * 88 + middleC] = 1;
  rolls.velocity_output[50 * 88 + middleC] = 0.5;

  assert.deepEqual(decodeNotes(rolls), [{ midi: 60, onset: 0.5, offset: 1.01, velocity: 0.5 }]);
});

test('a transcription starts at its first note and gets a steady beat', () => {
  const detected = Array.from({ length: 16 }, (_, i) => (
    { midi: i % 2 ? 72 : 48, onset: 2 + i * 0.5, offset: 2.4 + i * 0.5, velocity: 0.6 }
  ));
  const { notes, beats } = toPiece(detected);
  assert.equal(notes[0].start, 0);
  assert.deepEqual([notes[0].hand, notes[1].hand], ['left', 'right']);
  assert.ok(Math.abs(beats[1].time - 0.5) < 0.011);
  assert.equal(beats.length % 4, 0);
});

test('audio without piano notes is reported', () => {
  assert.throws(() => toPiece([]), /Keine Klaviertöne/);
});

test('a ringing note counts as held only until the same hand plays again', () => {
  const note = (midi, onset, offset) => ({ midi, onset, offset, velocity: 0.6 });
  // A bass note under the pedal, a left-hand chord and a right-hand note above it.
  const { notes } = toPiece([note(36, 0, 1.8), note(72, 0.2, 1.8), note(52, 0.6, 1.8), note(55, 0.62, 1.8)]);
  assert.deepEqual(notes.map((n) => +n.duration.toFixed(2)), [0.6, 1.6, 1.2, 1.18]);
  assert.deepEqual(notes.map((n) => +n.ring.toFixed(2)), [1.8, 1.6, 1.2, 1.18]);
});

test('a ringing note keeps sounding after its key is released', () => {
  const notes = [{ midi: 36, hand: 'left', velocity: 0.6, start: 0, duration: 0.5, ring: 1.5 }];
  const session = createSession(notes, { mode: 'listen', hand: 'both', beats: [{ time: 0, bar: 0, beat: 0 }] });
  session.seek(0);
  assert.equal(session.advance(0.1).started.length, 1);
  assert.equal(session.sounding.length, 1);
  assert.deepEqual(session.advance(0.6).ended, []);
  assert.equal(session.sounding.length, 0);
  assert.equal(session.advance(1).ended.length, 1);
});

test('a blip an overtone above a struck note is dropped, any other short note stays visible', () => {
  const note = (midi, onset, offset) => ({ midi, onset, offset, velocity: 0.6 });
  const { notes } = toPiece([note(48, 0, 1), note(60, 0.01, 0.06), note(64, 0.02, 0.07), note(72, 2, 2.05)]);
  assert.deepEqual(notes.map((n) => n.midi), [48, 64, 72]);
  assert.deepEqual(notes.map((n) => +n.duration.toFixed(2)), [1, 0.15, 0.15]);
  assert.deepEqual(notes.map((n) => +n.ring.toFixed(2)), [1, 0.15, 0.15]);
});

test('a note is not cut to a sliver by the next one, except when its own key is struck again', () => {
  const note = (midi, onset, offset) => ({ midi, onset, offset, velocity: 0.6 });
  const { notes } = toPiece([note(64, 0, 1), note(67, 0.08, 1), note(72, 0.5, 0.6), note(72, 0.6, 1)]);
  assert.deepEqual(notes.map((n) => +n.duration.toFixed(2)), [0.5, 0.42, 0.1, 0.4]);
});

// Stands in for a model thread: answers each segment with itself, or every message with `failure`.
const fakeWorker = (delay, failure) => {
  const worker = {
    postMessage({ audio }) {
      const answer = failure ? { error: failure } : audio ? { rolls: audio } : {};
      setTimeout(() => worker.onmessage({ data: answer }), audio ? delay : 0);
    },
  };
  return worker;
};

test('segments keep their order although the threads finish out of order', async () => {
  const progress = [];
  const workers = [fakeWorker(15), fakeWorker(1)];
  const rolls = await runNetwork(workers, 'model', ['a', 'b', 'c', 'd'], (fraction) => progress.push(fraction));
  assert.deepEqual(rolls, ['a', 'b', 'c', 'd']);
  assert.deepEqual(progress, [0.25, 0.5, 0.75, 1]);
});

test('a failing thread fails the recognition', async () => {
  await assert.rejects(runNetwork([fakeWorker(1, 'kaputt')], 'model', ['a'], () => {}), /kaputt/);
});

// A bass note on the first beat of each bar, lighter chords on the others, played at `times`.
function accompaniment(beatsPerBar, times, pickup = 0) {
  return times.flatMap((onset, i) => {
    const onDownbeat = i >= pickup && (i - pickup) % beatsPerBar === 0;
    const midis = i < pickup ? [72] : onDownbeat ? [36, 72] : [55, 59];
    return midis.map((midi) => ({ midi, onset, offset: onset + 0.3, velocity: 0.6 }));
  });
}
const steady = (beat, count) => Array.from({ length: count }, (_, i) => 1 + i * beat);
const downbeats = (beats) => beats.filter((b) => b.beat === 0).map((b) => b.time);
// Every expected downbeat, counted from the first note, has a bar line close to it.
function assertBarLines(beats, expected) {
  const lines = downbeats(beats);
  const missed = expected.filter((time) => !lines.some((line) => Math.abs(line - time) < 0.04));
  assert.deepEqual(missed.map((t) => +t.toFixed(2)), []);
}
const everyNth = (times, n) => times.filter((_, i) => i % n === 0).map((t) => t - times[0]);

test('bar lines do not drift away from the notes over a long piece', () => {
  const times = steady(60 / 113, 240); // the beat is not a whole number of analysis frames
  assertBarLines(toPiece(accompaniment(4, times)).beats, everyNth(times, 4));
});

test('a waltz gets three beats to the bar', () => {
  const times = steady(0.6, 72);
  const { beats } = toPiece(accompaniment(3, times));
  assert.equal(Math.max(...beats.map((b) => b.beat)), 2);
  assertBarLines(beats, everyNth(times, 3));
});

test('a pickup stands before the first full bar', () => {
  const { notes, beats } = toPiece(accompaniment(4, steady(0.5, 33), 1));
  assert.equal(beats[0].time, 0);
  assert.ok(Math.abs(notes[0].start - 1.5) < 0.02, `first note at ${notes[0].start}`);
  assertBarLines(beats, [2, 4, 6]);
});

test('bar lines follow a player who slows down', () => {
  const times = [1];
  for (let i = 1; i < 96; i++) times.push(times[i - 1] + 0.5 + (0.1 * i) / 96); // 120 down to 100 bpm
  assertBarLines(toPiece(accompaniment(4, times)).beats, everyNth(times, 4));
});

test('a key plays the nearest pitch recorded for how hard it was struck', () => {
  const recording = (midi, top) => ({ midi, top });
  const layers = toLayers([recording(60, 127), recording(63, 60), recording(60, 60), recording(66, 127)]);
  const picked = (midi, velocity) => pickRecording(layers, midi, velocity);
  assert.deepEqual(picked(62, 60 / 127), recording(63, 60));
  assert.deepEqual(picked(62, 61 / 127), recording(60, 127));
  assert.deepEqual(picked(108, 1), recording(66, 127));
});

test('every recorded instrument on offer is one the sample tool builds', () => {
  const tool = fs.readFileSync(path.join(__dirname, '..', 'tools', 'make_samples.py'), 'utf8');
  const built = [...tool.matchAll(/(?:Instrument|versilian)\(\s*"(\w+)"/g)].map((match) => match[1]);
  const recorded = INSTRUMENTS.filter((instrument) => !instrument.patch);
  assert.deepEqual(built.toSorted(), recorded.map((instrument) => instrument.id).toSorted());
});

// Just enough of Web Audio to see which oscillators and recordings are started and stopped.
function fakeAudio() {
  const started = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} });
  const node = () => {
    const made = { connect: (next) => next, stops: [] };
    for (const name of ['gain', 'frequency', 'detune', 'Q', 'threshold', 'ratio', 'playbackRate']) made[name] = param();
    made.start = () => started.push(made);
    made.stop = (at) => made.stops.push(at);
    return made;
  };
  globalThis.AudioContext = class {
    currentTime = 0;
    sampleRate = 100;
    createGain = node;
    createOscillator = node;
    createBiquadFilter = node;
    createBufferSource = node;
    createConvolver = node;
    createDynamicsCompressor = node;
    createBuffer = (channels, length) => ({ getChannelData: () => new Float32Array(length) });
    decodeAudioData = async () => ({});
  };
  return started;
}

const recording = { midi: 60, top: 127, gain: 1, tune: 0, data: '' };
const instrument = (id) => INSTRUMENTS.find((candidate) => candidate.id === id);

test('every synthesizer sounds its oscillators and falls silent after the key is released', async () => {
  for (const chosen of INSTRUMENTS.filter((candidate) => candidate.patch)) {
    const started = fakeAudio();
    const synth = createSynth();
    await synth.loadInstrument(chosen);
    synth.noteOn('user:60', 60, 0.7);
    synth.noteOff('user:60');
    assert.ok(started.length >= chosen.patch.oscillators.length, chosen.id);
    assert.ok(started.every((source) => source.stops.length > 0), chosen.id);
  }
});

test('only the top keys of a piano ring on after release', async () => {
  for (const [id, damped] of [['salamander', false], ['vibraphone', true]]) {
    const started = fakeAudio();
    const synth = createSynth();
    await synth.loadInstrument(instrument(id), [recording]);
    synth.noteOn('user:96', 96, 0.7);
    synth.noteOff('user:96');
    assert.equal(started[0].stops.length > 0, damped, id);
  }
});

test('a choice made while recordings are still being decoded wins', async () => {
  fakeAudio();
  const synth = createSynth();
  const slow = synth.loadInstrument(instrument('salamander'), [recording]);
  const quick = synth.loadInstrument(instrument('organ'));
  assert.deepEqual(await Promise.all([slow, quick]), [false, true]);
});
