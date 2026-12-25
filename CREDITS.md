# Credits

## Instrument samples

| In the app       | Recordings                                                                            | Licence                                                      |
| ---------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Yamaha C5 Flügel | [Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| Yamaha C3 Flügel | [Headroom Piano](https://github.com/sfzinstruments/BengtNilsson.HeadroomPiano) by Bengt Nilsson (close microphone) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Steinway Flügel  | [Splendid Grand Piano](https://github.com/sfzinstruments/SplendidGrandPiano), samples by AKAI | Public domain                                  |
| Kawai Klavier    | [Upright Piano KW](https://github.com/freepats/upright-piano-KW) by FreePats          | [CC0](https://creativecommons.org/publicdomain/zero/1.0/)    |
| Honky-Tonk       | [Piano FB](https://github.com/freepats/old-piano-FB) by Piotr Barcz and FreePats      | [CC0](https://creativecommons.org/publicdomain/zero/1.0/)    |
| Rhodes Mark I    | [jRhodes3d](https://github.com/sfzinstruments/jlearman.jRhodes3d) by Jeff Learman     | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)    |
| Wurlitzer EP200  | [E-Pianos](https://github.com/sfzinstruments/GregSullivan.E-Pianos) by Greg Sullivan  | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)    |
| Yamaha CP80      | [E-Pianos](https://github.com/sfzinstruments/GregSullivan.E-Pianos) by Greg Sullivan  | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)    |
| Klassische Gitarre | [Spanish Classical Guitar](https://github.com/freepats/spanish-classical-guitar) by FreePats | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| Konzertharfe, Cembalo, Vibraphon, Marimba, Glockenspiel, Kalimba | [Versilian Community Sample Library](https://github.com/sgossner/VCSL) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |

The synthesizer sounds are computed in the browser by `js/synth.js` and use no recordings.

The samples are **not** covered by this repository's MIT license. They are not stored here either:
`tools/make_samples.py` downloads them from pinned commits when the site is built, and changes them as follows:

- keeps one recorded pitch per minor third, and 6 of the 16 velocity layers of the Salamander
- removes the silence before each attack
- shortens each recording to 5–10 seconds with a fade-out
- re-encodes to Opus at 128 kbit/s and embeds the result as base64
- brings every touch layer to the same loudness, so that volume follows the touch alike on every instrument

## Transcription model

[High-resolution piano transcription](https://github.com/bytedance/piano_transcription) by Qiuqiang Kong and
colleagues at ByteDance. The [trained weights](https://zenodo.org/records/4034264) are licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and are **not** covered by this repository's MIT license.
`tools/export_model.py` changes them as follows: keeps only the note model, converts it to ONNX and stores the
large weights as 16-bit floats.

`js/transcribe-core.js` ports the model's post-processing from
[piano_transcription_inference](https://github.com/qiuqiangkong/piano_transcription_inference).

> MIT License, Copyright (c) 2026 Qiuqiang Kong
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation
> the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
> to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of
> the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
> THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
> CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
> DEALINGS IN THE SOFTWARE.

The model runs in [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT, Microsoft).

## Practice pieces

"Aufwärmen" and "Regenwalzer" were written for this project and are covered by its MIT license.
