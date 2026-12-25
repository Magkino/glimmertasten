// Sound: sampled instruments and synthesizers with a little room reverb, plus the metronome click.
(function (root) {
  'use strict';

  // Plays until the first recordings are decoded, or without them.
  const STAND_IN = {
    oscillators: [{ type: 'triangle' }, { type: 'sine', ratio: 2, gain: 0.35 }, { type: 'sine', ratio: 3, gain: 0.12 }],
    attack: 0.008,
    decay: 0.65,
    sustain: 0,
    release: 0.09,
    level: 0.35,
  };
  const DAMPER_SECONDS = 0.09; // how fast a released recording dies away, unless the instrument says otherwise
  const HIGHEST_DAMPED_KEY = 89; // piano strings above this have no dampers and ring on
  const HIGHEST_CUTOFF = 18000;

  // Decaying noise is a serviceable impulse response for a small room.
  function roomImpulse(context, seconds) {
    const length = Math.round(context.sampleRate * seconds);
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3.5;
    }
    return impulse;
  }

  // Recordings grouped by how hard the key was struck for them, softest first.
  function toLayers(samples) {
    const byTop = new Map();
    for (const sample of samples) {
      if (!byTop.has(sample.top)) byTop.set(sample.top, []);
      byTop.get(sample.top).push(sample);
    }
    return [...byTop].sort(([a], [b]) => a - b).map(([top, recordings]) => ({ top, recordings }));
  }

  // The nearest pitch among the recordings for this velocity.
  function pickRecording(layers, midi, velocity) {
    const layer = layers.find(({ top }) => Math.round(velocity * 127) <= top) ?? layers[layers.length - 1];
    const distance = (recording) => Math.abs(recording.midi - midi);
    return layer.recordings.reduce((best, next) => (distance(next) < distance(best) ? next : best));
  }

  // A plain loop: Uint8Array.from with a mapping function is twenty times slower and froze the page.
  function bytesOf(base64) {
    const text = atob(base64);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes.buffer;
  }

  // The recordings are levelled to one another when they are built, so loudness follows the touch in the
  // same way on every instrument.
  const touchGain = (velocity) => 0.9 * (velocity / 0.7) ** 1.2;

  // Moves an audio parameter from one value towards another, fast at first.
  function glide(param, from, to, seconds, at) {
    param.setValueAtTime(from, at);
    param.setTargetAtTime(to, at, seconds);
  }

  function createSynth() {
    const context = new AudioContext({ latencyHint: 'interactive' });
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 12;
    limiter.connect(context.destination);
    const reverb = context.createConvolver();
    reverb.buffer = roomImpulse(context, 1.8);
    const reverbLevel = context.createGain();
    reverbLevel.gain.value = 0.16;
    reverb.connect(reverbLevel).connect(limiter);

    let layers = []; // empty for synthesizers and until the first recordings have been loaded
    let patch = STAND_IN; // what plays while there are no recordings
    let damperSeconds = DAMPER_SECONDS;
    let highestDamped = HIGHEST_DAMPED_KEY;
    let latestLoad = 0;
    const voices = new Map(); // key -> stop function
    const sustained = new Set();
    let pedalDown = false;

    // Switches the instrument; a synthesizer comes with no recordings. Resolves to false if a later call has
    // overtaken this one.
    async function loadInstrument(instrument, samples = []) {
      const load = ++latestLoad;
      const decoded = await Promise.all(
        samples.map(async ({ data, ...sample }) => {
          return { ...sample, buffer: await context.decodeAudioData(bytesOf(data)) };
        }),
      );
      if (load !== latestLoad) return false;
      layers = toLayers(decoded);
      patch = instrument.patch ?? STAND_IN;
      damperSeconds = instrument.damperSeconds ?? DAMPER_SECONDS;
      highestDamped = instrument.highKeysRing ? HIGHEST_DAMPED_KEY : Infinity;
      return true;
    }

    // A voice fed by the closest recording. `output` is what fades out when the key is released.
    function playRecording(midi, velocity, at) {
      const recording = pickRecording(layers, midi, velocity);
      const source = context.createBufferSource();
      source.buffer = recording.buffer;
      source.playbackRate.value = 2 ** ((midi - recording.midi + recording.tune / 100) / 12);
      const output = context.createGain();
      output.gain.value = touchGain(velocity) * recording.gain;
      source.connect(output);
      source.start(at);
      return { output, sources: [source], releaseSeconds: damperSeconds };
    }

    // A voice made of oscillators, as described by `patch` (see js/instruments.js).
    function playPatch(midi, velocity, at) {
      const { attack, decay, sustain, release, level, filter, vibrato, fm } = patch;
      const frequency = 440 * 2 ** ((midi - 69) / 12);
      const sources = [];
      const oscillator = (type, hertz) => {
        const node = context.createOscillator();
        node.type = type;
        node.frequency.value = hertz;
        sources.push(node);
        return node;
      };
      const amplifier = (value) => {
        const node = context.createGain();
        node.gain.value = value;
        return node;
      };

      const peak = level * touchGain(velocity);
      const envelope = amplifier(0);
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(peak, at + attack);
      envelope.gain.setTargetAtTime(peak * sustain, at + attack, decay);
      const output = amplifier(1);
      envelope.connect(output);

      let input = envelope;
      if (filter) {
        input = context.createBiquadFilter();
        input.Q.value = filter.q;
        const cutoff = (harmonic) => Math.min(HIGHEST_CUTOFF, harmonic * frequency);
        glide(input.frequency, cutoff(filter.from), cutoff(filter.to), filter.seconds, at);
        input.connect(envelope);
      }

      let wobble; // vibrato depth in cents, shared by all oscillators
      if (vibrato) {
        wobble = amplifier(0);
        wobble.gain.setTargetAtTime(vibrato.cents, at + vibrato.delay, 0.1);
        oscillator('sine', vibrato.rate).connect(wobble);
      }

      let modulation; // frequency modulation in Hz, shared by all oscillators
      if (fm) {
        const hertz = fm.ratio * frequency;
        modulation = amplifier(0);
        glide(modulation.gain, fm.from * hertz, fm.to * hertz, fm.seconds, at);
        oscillator('sine', hertz).connect(modulation);
      }

      for (const { type, ratio = 1, detune = 0, gain = 1 } of patch.oscillators) {
        const node = oscillator(type, ratio * frequency);
        node.detune.value = detune;
        wobble?.connect(node.detune);
        modulation?.connect(node.frequency);
        node.connect(amplifier(gain)).connect(input);
      }

      for (const source of sources) {
        source.start(at);
        if (sustain === 0) source.stop(at + attack + 8 * decay); // silent by then
      }
      return { output, sources, releaseSeconds: release };
    }

    function stop(key) {
      const release = voices.get(key);
      if (!release) return;
      voices.delete(key);
      sustained.delete(key);
      release();
    }

    function start(key, midi, velocity) {
      stop(key);
      const at = context.currentTime;
      const play = layers.length ? playRecording : playPatch;
      const { output, sources, releaseSeconds } = play(midi, velocity, at);
      output.connect(limiter);
      output.connect(reverb);
      const damped = midi <= highestDamped;
      voices.set(key, () => {
        if (!damped) return;
        const end = context.currentTime;
        output.gain.setTargetAtTime(0.0001, end, releaseSeconds);
        for (const source of sources) source.stop(end + 7 * releaseSeconds);
      });
    }

    // Keys are strings such as "user:60" or "song:60" so the player and the song never cut each other off.
    return {
      loadInstrument,
      resume: () => context.resume().catch((error) => console.error('Ton kann nicht gestartet werden:', error)),
      noteOn(key, midi, velocity) {
        sustained.delete(key);
        start(key, midi, velocity);
      },
      noteOff(key) {
        if (pedalDown && key.startsWith('user:')) sustained.add(key);
        else stop(key);
      },
      sustain(down) {
        pedalDown = down;
        if (!down) [...sustained].forEach(stop);
      },
      stopSong() {
        [...voices.keys()].filter((key) => key.startsWith('song:')).forEach(stop);
      },
      // Metronome tick `delay` seconds from now; scheduled on the audio clock so it stays steady.
      click(delay, accent) {
        const at = context.currentTime + delay;
        const oscillator = context.createOscillator();
        oscillator.frequency.value = accent ? 1760 : 1175;
        const envelope = context.createGain();
        envelope.gain.setValueAtTime(accent ? 0.35 : 0.22, at);
        envelope.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
        oscillator.connect(envelope).connect(limiter);
        oscillator.start(at);
        oscillator.stop(at + 0.06);
      },
    };
  }

  const api = { createSynth, toLayers, pickRecording };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Synth = api;
})(this);
