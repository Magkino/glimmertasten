"""Download piano recordings and pack each instrument into one script file.

The app is opened from disk, where browsers do not let pages fetch files, so the
audio is embedded as base64 in plain <script> files that the app loads on demand.

usage: make_samples.py [OUTPUT_FOLDER]

Who made the recordings and under which licence: CREDITS.md.
"""

import base64
import json
import re
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import partial
from pathlib import Path

# The Salamander and Headroom grands are recorded a minor third apart; the others are thinned to that.
SPACING = 3
FADE_SECONDS = 1.5
# The Salamander layer whose loudness all layers of all instruments are brought to.
REFERENCE_LAYER = 68
ATTEMPTS = 3
PARALLEL = 8
DEFAULT_OUTPUT = Path(__file__).resolve().parent.parent / "samples"

Read = Callable[[str], str]


@dataclass(frozen=True)
class Recording:
    path: str  # within the instrument's repository
    midi: int  # pitch that was recorded
    top: int  # hardest MIDI velocity it is played for
    volume: float = 0.0  # dB the instrument's own map adds to even out the keys
    tune: float = 0.0  # cents


@dataclass(frozen=True)
class Instrument:
    name: str  # the app's id for it, see js/instruments.js
    repository: str
    commit: str
    recordings: Callable[[Read], list[Recording]]
    credit: str


def midi_of(key: str) -> int:
    """SFZ writes keys as numbers or names, with C4 as 60."""
    if key.isdigit():
        return int(key)
    name, octave = key[:-1].upper(), int(key[-1])
    semitone = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[name[0]]
    return (octave + 1) * 12 + semitone + {"": 0, "#": 1, "B": -1}[name[1:]]


def sfz_regions(text: str) -> Iterator[dict[str, str]]:
    """The opcodes of every <region> of an SFZ file, on top of those of its <group>."""
    group: dict[str, str] = {}
    for header, body in re.findall(r"<(\w+)>([^<]*)", re.sub(r"//.*", "", text)):
        opcodes = dict(re.findall(r"(\w+)=([^\n]*?)(?=\s+\w+=|\s*$)", body, re.MULTILINE))
        if header == "group":
            group = opcodes
        elif header == "region":
            yield group | opcodes


def mapped(sfz: str, folder: str = "") -> Callable[[Read], list[Recording]]:
    """Recordings as listed by one SFZ file, with sample paths relative to `folder`."""

    def recordings(read: Read) -> list[Recording]:
        return [
            Recording(
                folder + region["sample"].replace("$EXT", "flac"),
                midi_of(region.get("pitch_keycenter") or region["key"]),
                int(region.get("hivel", 127)),
                float(region.get("volume", 0)),
                float(region.get("tune", 0)),
            )
            for region in sfz_regions(read(sfz))
        ]

    return recordings


def salamander(read: Read) -> list[Recording]:
    # Six of the sixteen recorded layers, each with the hardest velocity it stands in for.
    layers = {3: 42, 6: 54, 8: 68, 10: 84, 12: 100, 14: 127}
    pitches = [
        (f"{name}{octave}", midi)
        for octave in range(9)
        for name, semitone in (("A", 9), ("C", 0), ("D#", 3), ("F#", 6))
        if 21 <= (midi := (octave + 1) * 12 + semitone) <= 108
    ]
    return [
        Recording(f"Samples/{pitch}v{layer}.flac", midi, top)
        for pitch, midi in pitches
        for layer, top in layers.items()
    ]


def headroom(read: Read) -> list[Recording]:
    return [
        Recording(f"Samples/HEADROOM PIANO LEVEL{level} CLOSE {midi}.flac", midi, top)
        for level, top in enumerate((59, 89, 105, 119, 127), start=1)
        for midi in range(21, 109, SPACING)
    ]


def steinway(read: Read) -> list[Recording]:
    return [
        Recording(f"Samples/{region['sample'].replace('$EXT', 'flac')}", midi_of(region["pitch_keycenter"]), top)
        for dynamic, top in (("PP", 67), ("MP", 84), ("MF", 100), ("FF", 127))
        for region in sfz_regions(read(f"Data/{dynamic}.txt"))
    ]


# The first one must be the Salamander: it provides the loudness the others are matched to.
INSTRUMENTS = (
    Instrument(
        "salamander",
        "sfzinstruments/SalamanderGrandPiano",
        "3382bf9496bba2486f5ab0de55a264d1dfc38404",
        salamander,
        "Salamander Grand Piano by Alexander Holm, CC BY 3.0",
    ),
    Instrument(
        "headroom",
        "sfzinstruments/BengtNilsson.HeadroomPiano",
        "2a7df3f7252227a3484202c1d61bc1bfe352a971",
        headroom,
        "Headroom Piano by Bengt Nilsson, CC BY 4.0",
    ),
    Instrument(
        "steinway",
        "sfzinstruments/SplendidGrandPiano",
        "1c595d827b7fd7f0be3134aaed0f90b3662a09cf",
        steinway,
        "Splendid Grand Piano, public domain samples by AKAI",
    ),
    Instrument(
        "upright",
        "freepats/upright-piano-KW",
        "570f6c60ed2eff67accad3b85d5b452e57a3ad28",
        mapped("UprightPianoKW-20220221.sfz"),
        "Upright Piano KW by FreePats, CC0",
    ),
    Instrument(
        "honkytonk",
        "freepats/old-piano-FB",
        "9707673c65d8a52d7b374af807384005564a89f2",
        mapped("PianoFB 20200401.sfz"),
        "Piano FB by Piotr Barcz and FreePats, CC0",
    ),
    Instrument(
        "rhodes",
        "sfzinstruments/jlearman.jRhodes3d",
        "4508215a0ec6613a2af19d6f4dc7b329e0e7bba0",
        mapped("jRhodes3d-mono-no-xfade.sfz", "jRhodes3d-mono/"),
        "jRhodes3d by Jeff Learman, CC BY 4.0",
    ),
    Instrument(
        "wurlitzer",
        "sfzinstruments/GregSullivan.E-Pianos",
        "8c3e581acda3594b553948ff0222d4f84a698376",
        mapped("Wurlitzer EP200/Wurlitzer EP200.sfz", "Wurlitzer EP200/Samples/"),
        "Wurlitzer EP200 by Greg Sullivan, CC BY 3.0",
    ),
    Instrument(
        "cp80",
        "sfzinstruments/GregSullivan.E-Pianos",
        "8c3e581acda3594b553948ff0222d4f84a698376",
        mapped("CP80/CP80.sfz", "CP80/Samples/"),
        "Yamaha CP80 by Greg Sullivan, CC BY 3.0",
    ),
)


def fetch(instrument: Instrument, path: str) -> bytes:
    repository = f"https://raw.githubusercontent.com/{instrument.repository}/{instrument.commit}"
    url = f"{repository}/{urllib.parse.quote(path)}"
    for attempt in range(1, ATTEMPTS):
        try:
            with urllib.request.urlopen(url, timeout=60) as response:
                return response.read()
        except OSError as error:
            print(f"retrying {url}: {error}", file=sys.stderr, flush=True)
            time.sleep(5 * attempt)
    with urllib.request.urlopen(url, timeout=60) as response:
        return response.read()


def fetch_text(instrument: Instrument, path: str) -> str:
    return fetch(instrument, path).decode("utf-8")


def thinned(recordings: list[Recording]) -> list[Recording]:
    """One recording per minor third in every layer is enough: the keys between are pitched from it."""
    kept = []
    for top in sorted({r.top for r in recordings}):
        last = -SPACING
        for recording in sorted((r for r in recordings if r.top == top), key=lambda r: r.midi):
            if recording.midi - last >= SPACING:
                kept.append(recording)
                last = recording.midi
    return kept


def seconds_for(midi: int) -> float:
    """High strings die away quickly, so their samples can be shorter."""
    if midi < 48:
        return 10.0
    return 8.0 if midi < 72 else 5.0


def volume_of(path: Path, *options: str) -> float:
    """Mean level in dB, as measured by ffmpeg."""
    command = ["ffmpeg", "-hide_banner", "-nostats", *options, "-i", str(path)]
    command += ["-af", "volumedetect", "-f", "null", "-"]
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    measured = re.search(r"mean_volume: (-?[\d.]+) dB", result.stderr)
    if result.returncode != 0 or measured is None:
        raise RuntimeError(f"ffmpeg cannot measure {path.name}:\n{result.stderr}")
    return float(measured[1])


def encode(source: Path, target: Path, seconds: float) -> None:
    filters = (
        # Cut the silence before the hammer strikes, or every note sounds late.
        "silenceremove=start_periods=1:start_threshold=-60dB,"
        # Reversed, so the fade sits at the end however long the recording is.
        f"atrim=end={seconds},areverse,afade=t=in:d={FADE_SECONDS},areverse"
    )
    command = ["ffmpeg", "-v", "error", "-i", str(source), "-af", filters, "-c:a", "libopus", "-b:a", "128k"]
    subprocess.run([*command, str(target)], check=True)


def convert(instrument: Instrument, recording: Recording) -> tuple[float, str]:
    """The loudness of one recording's first half second and its base64 audio."""
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / "source.flac"
        target = Path(folder) / "sample.ogg"
        source.write_bytes(fetch(instrument, recording.path))
        encode(source, target, seconds_for(recording.midi))
        loudness = volume_of(target, "-t", "0.5")
        return loudness, base64.b64encode(target.read_bytes()).decode("ascii")


def layer_levels(recordings: list[Recording], loudness: list[float]) -> dict[int, float]:
    """Typical loudness in dB of every touch layer around the middle of the keyboard."""
    middle = [(r.top, value + r.volume) for r, value in zip(recordings, loudness, strict=True) if 48 <= r.midi <= 72]
    return {top: statistics.median(value for layer, value in middle if layer == top) for top, _ in middle}


def main(output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    reference = None
    for instrument in INSTRUMENTS:
        recordings = thinned(instrument.recordings(partial(fetch_text, instrument)))
        with ThreadPoolExecutor(PARALLEL) as pool:
            converted = list(pool.map(partial(convert, instrument), recordings))
        levels = layer_levels(recordings, [loudness for loudness, _ in converted])
        if reference is None:
            reference = levels[REFERENCE_LAYER]
        # Every layer of every instrument is brought to one loudness, so that the app alone decides how
        # loud a touch sounds and the layers only contribute the change of tone.
        samples = [
            {
                "midi": r.midi,
                "top": r.top,
                "gain": round(10 ** ((r.volume + reference - levels[r.top]) / 20), 3),
                "tune": r.tune,
                "data": data,
            }
            for r, (_, data) in zip(recordings, converted, strict=True)
        ]
        target = output / f"{instrument.name}.js"
        target.write_text(
            f"// {instrument.credit}. Generated by tools/make_samples.py.\n"
            f"(window.PIANO_SETS ??= {{}})[{json.dumps(instrument.name)}] = "
            f"{json.dumps(samples, separators=(',', ':'))};\n",
            encoding="ascii",
        )
        print(f"{instrument.name}: {len(samples)} samples, {target.stat().st_size / 1e6:.1f} MB", flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_OUTPUT)
