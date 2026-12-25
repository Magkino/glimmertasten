// One model thread: runs the transcription network on the segments it is sent. It computes on the
// processor, because the page needs the graphics chip to stay responsive.
'use strict';

importScripts('../model/ort.wasm.min.js');

ort.env.wasm.wasmPaths = new URL('../model/', self.location.href).href;
// The page already starts one worker per thread.
ort.env.wasm.numThreads = 1;

let session;

// {model} loads the network and answers {}; {audio} answers {rolls}; a failure answers {error}.
self.addEventListener('message', async ({ data }) => {
  try {
    if (data.model) {
      session = await ort.InferenceSession.create(data.model, { executionProviders: ['wasm'] });
      self.postMessage({});
      return;
    }
    const outputs = await session.run({ audio: new ort.Tensor('float32', data.audio, [1, data.audio.length]) });
    self.postMessage({ rolls: Object.fromEntries(Object.entries(outputs).map(([name, tensor]) => [name, tensor.data])) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
});
