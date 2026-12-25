'use strict';

const globals = (names) => Object.fromEntries(names.split(' ').map((name) => [name, 'readonly']));

module.exports = [
  require('@eslint/js').configs.recommended,
  {
    files: ['js/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: globals(
        'window document navigator performance console module requestAnimationFrame AudioContext Option atob ResizeObserver OfflineAudioContext Worker AbortController location self importScripts ' +
          'fetch URL ort localStorage Instruments MidiFile Songs Practice Input Synth Renderer TranscribeCore Transcriber',
      ),
    },
  },
  {
    files: ['test/**/*.js', 'tools/**/*.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals('require module __dirname Buffer process console setTimeout') },
  },
];
