// Sound: a sampled grand piano with a little room reverb, plus the metronome click.
// Until the samples are decoded, or without them, a simple synthesizer stands in.
(function (root) {
  'use strict';

  const PARTIALS = [
    { type: 'triangle', ratio: 1, gain: 1 },
    { type: 'sine', ratio: 2, gain: 0.35 },
    { type: 'sine', ratio: 3, gain: 0.12 },
  ];
  const HIGHEST_DAMPED_KEY = 89; // strings above this have no dampers and ring on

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

    let layers = []; // empty until an instrument has been loaded
    let highestDamped = HIGHEST_DAMPED_KEY;
    let latestLoad = 0;
    const voices = new Map(); // key -> stop function
    const sustained = new Set();
    let pedalDown = false;

    // Switches to another set of recordings. Resolves to false if a later call has overtaken this one.
    async function loadSamples(samples, { electric = false } = {}) {
      const load = ++latestLoad;
      const decoded = await Promise.all(
        samples.map(async ({ data, ...sample }) => {
          return { ...sample, buffer: await context.decodeAudioData(bytesOf(data)) };
        }),
      );
      if (load !== latestLoad) return false;
      layers = toLayers(decoded);
      // Electric pianos damp every key.
      highestDamped = electric ? Infinity : HIGHEST_DAMPED_KEY;
      return true;
    }

    // Returns a gain node that fades out on release, fed by the closest recording.
    function playRecording(midi, velocity, at) {
      const recording = pickRecording(layers, midi, velocity);
      const source = context.createBufferSource();
      source.buffer = recording.buffer;
      source.playbackRate.value = 2 ** ((midi - recording.midi + recording.tune / 100) / 12);
      const envelope = context.createGain();
      envelope.gain.value = touchGain(velocity) * recording.gain;
      source.connect(envelope);
      source.start(at);
      return { envelope, sources: [source] };
    }

    function playSynthetic(midi, velocity, at) {
      const frequency = 440 * 2 ** ((midi - 69) / 12);
      const envelope = context.createGain();
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.exponentialRampToValueAtTime(0.28 * velocity, at + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + 5);
      const sources = PARTIALS.map((partial) => {
        const oscillator = context.createOscillator();
        oscillator.type = partial.type;
        oscillator.frequency.value = frequency * partial.ratio;
        const gain = context.createGain();
        gain.gain.value = partial.gain;
        oscillator.connect(gain).connect(envelope);
        oscillator.start(at);
        oscillator.stop(at + 5.1);
        return oscillator;
      });
      return { envelope, sources };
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
      const { envelope, sources } = layers.length
        ? playRecording(midi, velocity, at)
        : playSynthetic(midi, velocity, at);
      envelope.connect(limiter);
      envelope.connect(reverb);
      voices.set(key, () => {
        if (midi > highestDamped) return;
        const end = context.currentTime;
        envelope.gain.cancelScheduledValues(end);
        envelope.gain.setTargetAtTime(0.0001, end, 0.09);
        for (const source of sources) source.stop(end + 0.6);
      });
    }

    // Keys are strings such as "user:60" or "song:60" so the player and the song never cut each other off.
    return {
      loadSamples,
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
