// Fails the model build if the JavaScript note decoding differs from the original Python code.
// usage: node check_port.js REFERENCE_FOLDER PATH/TO/transcribe-core.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const [folder, corePath] = process.argv.slice(2);
const { deframe, decodeNotes } = require(path.resolve(corePath));
const FRAMES_PER_WINDOW = 1001;
const TOLERANCE_SECONDS = 0.001;

const read = (name) => {
  const bytes = fs.readFileSync(path.join(folder, `${name}.f32`));
  const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const size = FRAMES_PER_WINDOW * 88;
  return Array.from({ length: values.length / size }, (_, i) => values.slice(i * size, (i + 1) * size));
};

const names = ['reg_onset_output', 'reg_offset_output', 'frame_output', 'velocity_output'];
const actual = decodeNotes(Object.fromEntries(names.map((name) => [name, deframe(read(name))])));
const expected = JSON.parse(fs.readFileSync(path.join(folder, 'notes.json'), 'utf8'));

const key = (note) => `${note.midi}:${note.onset.toFixed(2)}`;
const byKey = new Map(actual.map((note) => [key(note), note]));
const mismatches = expected.filter((want) => {
  const got = byKey.get(key(want));
  return !got || Math.abs(got.offset - want.offset) > TOLERANCE_SECONDS;
});
if (mismatches.length || actual.length !== expected.length) {
  console.error(`port differs: ${actual.length} notes, expected ${expected.length}, ${mismatches.length} mismatches`);
  console.error(mismatches.slice(0, 5));
  process.exit(1);
}
console.log(`port matches the original on all ${expected.length} notes`);
