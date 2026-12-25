// The pianos to choose from. tools/make_samples.py builds samples/<id>.js for each of them.
(function (root) {
  'use strict';

  const INSTRUMENTS = [
    { id: 'salamander', name: 'Yamaha C5 Flügel', credit: 'Salamander Grand Piano, Alexander Holm (CC BY 3.0)' },
    { id: 'headroom', name: 'Yamaha C3 Flügel', credit: 'Headroom Piano, Bengt Nilsson (CC BY 4.0)' },
    { id: 'steinway', name: 'Steinway Flügel', credit: 'Splendid Grand Piano, AKAI (gemeinfrei)' },
    { id: 'upright', name: 'Kawai Klavier', credit: 'Upright Piano KW, FreePats (CC0)' },
    { id: 'honkytonk', name: 'Honky-Tonk', credit: 'Piano FB, Piotr Barcz und FreePats (CC0)' },
    { id: 'rhodes', name: 'Rhodes Mark I', credit: 'jRhodes3d, Jeff Learman (CC BY 4.0)', electric: true },
    { id: 'wurlitzer', name: 'Wurlitzer EP200', credit: 'Greg Sullivan (CC BY 3.0)', electric: true },
    { id: 'cp80', name: 'Yamaha CP80', credit: 'Greg Sullivan (CC BY 3.0)', electric: true },
  ];

  const api = { INSTRUMENTS };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Instruments = api;
})(this);
