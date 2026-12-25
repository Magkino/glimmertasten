<div align="center">

# Glimmertasten

**A piano trainer that runs entirely in your browser.**

Falling notes, many instruments and real rhythm training, with a MIDI keyboard or just your computer keyboard.

[**Play it now →**](https://magkino.github.io/glimmertasten/)

[![Deploy](https://github.com/Magkino/glimmertasten/actions/workflows/deploy.yml/badge.svg)](https://github.com/Magkino/glimmertasten/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-c8a35b.svg)](LICENSE)

![Glimmertasten playing a piece with both hands](docs/screenshot.jpg)

</div>

The interface is in German.

## Features

- **Three modes:** *Lernen* waits for the right key, *Im Takt* keeps time and judges you, *Anhören* plays the piece.
- **Rhythm training:** count-in, metronome, per-note verdicts, an early/late tendency, one-click practice of your
  weakest bars and a tempo trainer that speeds up after clean runs.
- **Practice tools:** left, right or both hands, 25–125 % tempo, and bar-accurate A/B loops.
- **Your own pieces:** drop a `.mid` file or a piano recording (`.mp3` and other audio) onto the window.
- **25 instruments:** grands (Yamaha C5 and C3, Steinway), upright and honky-tonk pianos, Rhodes, Wurlitzer and CP80,
  harp, harpsichord, classical guitar, vibraphone, marimba, glockenspiel, kalimba, and ten synthesizer sounds, with
  sustain pedal and a light room reverb.
- **Private:** no accounts, no tracking. Files you load never leave your computer.

## Playing

| Action              | MIDI keyboard  | Computer keyboard (German layout)       |
| ------------------- | -------------- | --------------------------------------- |
| Lower octave        | play the keys  | `Y` to `-`, sharps on `S D G H J L Ö`   |
| Upper octave        | play the keys  | `Q` to `+`, sharps on the number row    |
| Shift octave        | on your device | `←` `→`                                 |
| Start / pause       |                | `Space`                                 |
| Start again         |                | `Enter`                                 |

MIDI needs Web MIDI support: use a Chromium browser such as Chrome, Edge or Brave and allow access when asked.
Safari has no Web MIDI. The app has been tested in Chromium only.

Bluetooth headphones delay the sound, which makes your timing look late. Use a cable or the speakers for rhythm
training.

## Learning from a recording

Load an MP3 and the notes are recognised in your browser; the file is never uploaded. The first time, the page
downloads about 75 MB (the model and its runtime). It runs on the processor in up to four background threads, so
the page stays usable meanwhile: on an Apple Silicon Mac a four-minute recording took about 40 seconds. Each thread needs
about 450 MB of memory.

- **Piano alone works.** Singing, other instruments or a band produce wrong notes.
- **Expect some extra notes,** often an octave above real ones. On test recordings made from the app's own
  piano samples it found 84–100 % of the notes, and 79–88 % of what it found was right. Real recordings have
  not been measured.
- **Key lengths are estimated.** A recording tells how long a string rings, not how long the key was down, so a
  note counts as held until the same hand plays again.
- **Bars and hands are estimated.** The beat follows the notes, a bar has three or four beats, and its first beat
  is where the bass reaches lowest. Pieces without such a bass, or in other metres, can get their bar lines wrong.
  Hands are split at middle C.
- It does not work from a copy opened from disk, because browsers block the worker there.

## Running locally

There is no build step and no server: clone the repository and open `index.html`. Recognising recordings is the
exception. It needs a web server and the model, which is built in Docker and downloads about 170 MB of weights:

```bash
docker build -f tools/Dockerfile.model -t piano-model .
docker create --name piano-model piano-model
docker cp piano-model:/out/. model
docker rm piano-model
```

The instrument samples are generated, not committed. Without them only the synthesizer sounds are available.
To create them (needs Python 3.12+ and ffmpeg, downloads about 750 MB):

```bash
python3 tools/make_samples.py   # or see tools/Dockerfile.samples to do it in Docker
```

## Development

```bash
npm ci
npm run lint
npm test
```

Without a local Node.js, run the same checks in Docker:

```bash
docker build -f tools/Dockerfile.test -t glimmertasten-test .
```

| Path              | Contents                                             |
| ----------------- | ---------------------------------------------------- |
| `js/practice.js`  | Practice rules: modes, timing verdicts, score, loops |
| `js/midi-file.js` | Standard MIDI File reader                            |
| `js/input.js`     | MIDI and computer keyboard                           |
| `js/transcribe*`  | Notes from a recording                               |
| `js/synth.js`     | Sample playback, synthesizer, reverb, metronome      |
| `js/instruments.js` | The instruments on offer and the synthesizer sounds |
| `js/render.js`    | Canvas: notes, keyboard and effects                  |
| `js/songs.js`     | Built-in practice pieces                             |
| `js/app.js`       | Connects the controls to everything above            |

Every push to `main` is linted and tested, then published to GitHub Pages.

See [CONTRIBUTING.md](CONTRIBUTING.md), [CHANGELOG.md](CHANGELOG.md) and [CREDITS.md](CREDITS.md).

## License

Code and practice pieces: [MIT](LICENSE). Instrument samples: [public domain, CC0 and CC BY](CREDITS.md). Transcription model:
[CC BY 4.0](CREDITS.md).
