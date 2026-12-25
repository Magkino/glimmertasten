// Turns an audio file into a piece: decodes it here and runs the model in several workers.
(function (root) {
  'use strict';

  const MODEL_URL = 'model/piano.onnx';
  const MAX_WORKERS = 4;
  // Each worker holds the network and needs about 450 MB.
  const GIGABYTES_PER_WORKER = 4;

  async function decodeMono(file) {
    // Decoding through a context resamples to the rate the model was trained on.
    const context = new OfflineAudioContext(1, 1, root.TranscribeCore.SAMPLE_RATE);
    let buffer;
    try {
      buffer = await context.decodeAudioData(await file.arrayBuffer());
    } catch (cause) {
      throw new Error('Diese Audiodatei kann der Browser nicht lesen.', { cause });
    }
    const mono = new Float32Array(buffer.length);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < data.length; i++) mono[i] += data[i] / buffer.numberOfChannels;
    }
    return mono;
  }

  async function download(url, onFraction, signal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`Modell nicht geladen (${response.status}).`);
    const total = Number(response.headers.get('content-length'));
    const reader = response.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(part.value);
      loaded += part.value.length;
      // A compressed transfer reports the smaller size, so cap the share.
      if (total) onFraction(Math.min(1, loaded / total));
    }
    const bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }

  // As many threads as cores and memory comfortably allow. Browsers that do not tell their memory
  // are assumed to have 8 GB.
  function workerCount(segments) {
    const cores = navigator.hardwareConcurrency || 2;
    const gigabytes = navigator.deviceMemory || 8;
    const wanted = Math.min(MAX_WORKERS, Math.floor(cores / 2), Math.floor(gigabytes / GIGABYTES_PER_WORKER), segments);
    return Math.max(1, wanted);
  }

  // Sends one message to a worker and resolves with its answer.
  function ask(worker, message) {
    return new Promise((resolve, reject) => {
      worker.onerror = (event) => reject(new Error(event.message || 'Die Erkennung ist abgestürzt.'));
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      worker.postMessage(message);
    });
  }

  // Runs every segment through the network; idle workers take the next one.
  async function runNetwork(workers, model, segments, onFraction) {
    const rolls = new Array(segments.length);
    let next = 0;
    let finished = 0;
    await Promise.all(workers.map(async (worker) => {
      await ask(worker, { model });
      while (next < segments.length) {
        const index = next++;
        rolls[index] = (await ask(worker, { audio: segments[index] })).rolls;
        onFraction(++finished / segments.length);
      }
    }));
    return rolls;
  }

  // onProgress(phase, fraction) with phase 'model' or 'analysis'. Aborting the signal stops the workers.
  async function transcribe(file, onProgress, signal) {
    // Browsers block both workers and downloads for pages opened from disk.
    if (location.protocol === 'file:') {
      throw new Error('Audio-Erkennung läuft nur in der Web-Version: magkino.github.io/glimmertasten');
    }
    const core = root.TranscribeCore;
    const segments = core.enframe(await decodeMono(file));
    signal.throwIfAborted();
    onProgress('model', 0);
    const model = await download(MODEL_URL, (fraction) => onProgress('model', fraction), signal);
    signal.throwIfAborted();

    const workers = Array.from({ length: workerCount(segments.length) }, () => new Worker('js/transcribe-worker.js'));
    const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    let outputs;
    try {
      onProgress('analysis', 0);
      const run = runNetwork(workers, model, segments, (fraction) => onProgress('analysis', fraction));
      outputs = await Promise.race([run, aborted]);
    } finally {
      for (const worker of workers) worker.terminate();
    }
    const rolls = Object.fromEntries(Object.keys(outputs[0]).map((name) => (
      [name, core.deframe(outputs.map((output) => output[name]))]
    )));
    return core.toPiece(core.decodeNotes(rolls));
  }

  const api = { transcribe, runNetwork };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Transcriber = api;
})(this);
