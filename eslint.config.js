'use strict';

const globals = (names) => Object.fromEntries(names.split(' ').map((name) => [name, 'readonly']));

module.exports = [
  require('@eslint/js').configs.recommended,
  {
    files: ['js/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: globals(
        'window document navigator performance console module requestAnimationFrame AudioContext Option atob ResizeObserver ' +
          'MidiFile Songs Practice Input Synth Renderer',
      ),
    },
  },
  {
    files: ['test/**/*.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals('require module __dirname Buffer') },
  },
];
