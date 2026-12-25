// The instruments to choose from. Those without a `patch` play recordings: tools/make_samples.py builds
// samples/<id>.js for each of them.
//
// highKeysRing: the top keys have no dampers, as on a piano. damperSeconds: how slowly a released recording
// dies away. patch: a synthesizer voice, played by js/synth.js:
//   oscillators  waveform, frequency ratio to the note, detune in cents, loudness
//   attack, decay, release in seconds; sustain is the share of the peak that stays while the key is held
//   filter       lowpass whose cutoff glides from one multiple of the note's frequency to another
//   fm           a sine that modulates the oscillators; its depth glides in the same way
//   vibrato      rate in Hz, depth in cents, delay in seconds
//   level        loudness, matched to the recordings
(function (root) {
  'use strict';

  const PIANOS = 'Klaviere';
  const ELECTRIC = 'E-Pianos';
  const STRUCK = 'Zupfen & Schlagen';
  const SYNTHS = 'Synthesizer';

  const piano = (id, name, credit) => ({ id, name, credit, group: PIANOS, highKeysRing: true });
  const recorded = (group, id, name, credit, damperSeconds) => ({ id, name, credit, group, damperSeconds });
  const synthesizer = (id, name, patch) => ({ id, name, credit: 'Synthesizer, im Browser erzeugt', group: SYNTHS, patch });
  const versilian = 'Versilian Community Sample Library (CC0)';

  const saw = (detune, ratio = 1, gain = 1) => ({ type: 'sawtooth', detune, ratio, gain });
  const square = (detune = 0, ratio = 1, gain = 1) => ({ type: 'square', detune, ratio, gain });
  const sine = (ratio, gain) => ({ type: 'sine', ratio, gain });

  const INSTRUMENTS = [
    piano('salamander', 'Yamaha C5 Flügel', 'Salamander Grand Piano, Alexander Holm (CC BY 3.0)'),
    piano('headroom', 'Yamaha C3 Flügel', 'Headroom Piano, Bengt Nilsson (CC BY 4.0)'),
    piano('steinway', 'Steinway Flügel', 'Splendid Grand Piano, AKAI (gemeinfrei)'),
    piano('upright', 'Kawai Klavier', 'Upright Piano KW, FreePats (CC0)'),
    piano('honkytonk', 'Honky-Tonk', 'Piano FB, Piotr Barcz und FreePats (CC0)'),

    recorded(ELECTRIC, 'rhodes', 'Rhodes Mark I', 'jRhodes3d, Jeff Learman (CC BY 4.0)'),
    recorded(ELECTRIC, 'wurlitzer', 'Wurlitzer EP200', 'Greg Sullivan (CC BY 3.0)'),
    recorded(ELECTRIC, 'cp80', 'Yamaha CP80', 'Greg Sullivan (CC BY 3.0)'),

    recorded(STRUCK, 'harp', 'Konzertharfe', versilian, 0.6),
    recorded(STRUCK, 'harpsichord', 'Cembalo', versilian),
    recorded(STRUCK, 'guitar', 'Klassische Gitarre', 'Spanish Classical Guitar, FreePats (CC0)', 0.2),
    recorded(STRUCK, 'vibraphone', 'Vibraphon', versilian, 0.2),
    recorded(STRUCK, 'marimba', 'Marimba', versilian, 0.3),
    recorded(STRUCK, 'glockenspiel', 'Glockenspiel', versilian, 0.8),
    recorded(STRUCK, 'kalimba', 'Kalimba', versilian, 0.5),

    synthesizer('pad', 'Warme Fläche', {
      oscillators: [saw(-11), saw(11), { type: 'triangle', ratio: 0.5, gain: 0.6 }],
      attack: 0.5,
      decay: 0.5,
      sustain: 0.9,
      release: 0.35,
      filter: { from: 2, to: 6, seconds: 0.8, q: 0.7 },
      level: 0.065,
    }),
    synthesizer('strings', 'Streicher', {
      oscillators: [saw(-14), saw(0), saw(14), saw(5, 2, 0.3)],
      attack: 0.18,
      decay: 0.3,
      sustain: 0.9,
      release: 0.15,
      filter: { from: 7, to: 7, seconds: 1, q: 0.5 },
      vibrato: { rate: 5.5, cents: 8, delay: 0.4 },
      level: 0.053,
    }),
    synthesizer('brass', 'Synth-Brass', {
      oscillators: [saw(-6), saw(6)],
      attack: 0.04,
      decay: 0.25,
      sustain: 0.75,
      release: 0.08,
      filter: { from: 1.5, to: 7, seconds: 0.07, q: 1 },
      level: 0.08,
    }),
    synthesizer('lead', 'Lead', {
      oscillators: [saw(0), square(7, 1, 0.5)],
      attack: 0.01,
      decay: 0.3,
      sustain: 0.8,
      release: 0.07,
      filter: { from: 14, to: 6, seconds: 0.2, q: 3 },
      vibrato: { rate: 5.5, cents: 14, delay: 0.3 },
      level: 0.085,
    }),
    synthesizer('bass', 'Synth-Bass', {
      oscillators: [square(0, 0.5, 0.8), saw(0)],
      attack: 0.005,
      decay: 0.4,
      sustain: 0.5,
      release: 0.05,
      filter: { from: 12, to: 3, seconds: 0.12, q: 5 },
      level: 0.08,
    }),
    synthesizer('pluck', 'Pluck', {
      oscillators: [saw(-5), saw(5)],
      attack: 0.004,
      decay: 0.35,
      sustain: 0,
      release: 0.08,
      filter: { from: 16, to: 2, seconds: 0.12, q: 2 },
      level: 0.18,
    }),
    synthesizer('chip', '8-Bit', {
      oscillators: [square()],
      attack: 0.002,
      decay: 0.1,
      sustain: 0.8,
      release: 0.015,
      level: 0.062,
    }),
    synthesizer('organ', 'Orgel', {
      oscillators: [sine(0.5, 0.6), sine(1, 1), sine(2, 0.7), sine(3, 0.45), sine(4, 0.3), sine(6, 0.15)],
      attack: 0.01,
      decay: 0.1,
      sustain: 1,
      release: 0.03,
      vibrato: { rate: 6.5, cents: 6, delay: 0 },
      level: 0.045,
    }),
    synthesizer('fmpiano', 'FM-E-Piano', {
      oscillators: [sine(1, 1)],
      attack: 0.004,
      decay: 1.2,
      sustain: 0,
      release: 0.09,
      fm: { ratio: 1, from: 2.2, to: 0.25, seconds: 0.35 },
      level: 0.11,
    }),
    synthesizer('fmbell', 'FM-Glocke', {
      oscillators: [sine(1, 1)],
      attack: 0.002,
      decay: 1.4,
      sustain: 0,
      release: 0.5,
      fm: { ratio: 3.5, from: 3, to: 0.2, seconds: 0.9 },
      level: 0.09,
    }),
  ];

  const api = { INSTRUMENTS };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Instruments = api;
})(this);
