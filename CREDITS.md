# Credits

## Piano samples

[Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm,
licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

The samples are **not** covered by this repository's MIT license. They are not stored here either:
`tools/make_samples.py` downloads them from a pinned commit when the site is built, and changes them as follows:

- keeps 3 of the 16 velocity layers, for the 30 recorded pitches
- removes the silence before each attack
- shortens each recording to 5–10 seconds with a fade-out
- re-encodes to Opus at 128 kbit/s and embeds the result as base64

## Practice pieces

"Aufwärmen" and "Regenwalzer" were written for this project and are covered by its MIT license.
