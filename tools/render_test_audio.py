"""Render pieces with known notes to MP3 with the app's piano samples, to measure transcription accuracy.

usage: render_test_audio.py SAMPLES.js SONGS.json OUTPUT_FOLDER
"""

import base64
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 48000
RELEASE = int(0.15 * RATE)
LEAD_IN_SECONDS = 0.5


def decode(data: str) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "pipe:1"],
        input=base64.b64decode(data),
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def render(samples: list[dict], notes: list[dict], target: Path) -> None:
    """Mix the notes as the app plays them: nearest sample, velocity layer, resampled to the pitch."""
    decoded: dict[tuple[int, int], np.ndarray] = {}
    tops = sorted({s["top"] for s in samples})
    total = int((max(n["start"] + n.get("rings", n["duration"]) for n in notes) + 2) * RATE)
    out = np.zeros(total, dtype=np.float32)
    for note in notes:
        top = next((t for t in tops if round(note["velocity"] * 127) <= t), tops[-1])
        sample = min((s for s in samples if s["top"] == top), key=lambda s: abs(s["midi"] - note["midi"]))
        key = (sample["midi"], top)
        if key not in decoded:
            decoded[key] = decode(sample["data"])
        source = decoded[key]
        ratio = 2 ** ((note["midi"] - sample["midi"]) / 12)
        sounds = note.get("rings", note["duration"])
        length = min(int(sounds * RATE) + RELEASE, int((len(source) - 1) / ratio))
        tone = np.interp(np.arange(length) * ratio, np.arange(len(source)), source)
        fade = min(RELEASE, length)
        tone[-fade:] *= np.linspace(1, 0, fade)
        start = int((note["start"] + LEAD_IN_SECONDS) * RATE)
        out[start : start + length] += (tone * note["velocity"] * sample["gain"]).astype(np.float32)[: total - start]
    out *= 0.8 / np.abs(out).max()
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "pipe:0"]
        + ["-b:a", "128k", str(target.with_suffix(".mp3"))],
        input=out.tobytes(),
        check=True,
    )
    target.with_suffix(".json").write_text(json.dumps(notes), encoding="utf-8")
    print(f"{target.name}: {len(notes)} notes, {total / RATE:.1f} s")


def dense_piece(seconds: float) -> list[dict]:
    """Random chords of up to four notes over five octaves, several onsets a second."""
    random = np.random.default_rng(seed=7)
    notes: list[dict] = []
    time = 0.0
    while time < seconds:
        for midi in random.choice(np.arange(36, 97), size=random.integers(1, 5), replace=False):
            duration, velocity = random.uniform(0.15, 0.8), random.uniform(0.3, 0.9)
            notes.append({"midi": int(midi), "start": time, "duration": float(duration), "velocity": float(velocity)})
        time += float(random.choice([0.15, 0.25, 0.4]))
    # A key cannot be struck again while it is held, so the earlier note ends first.
    for i, note in enumerate(notes):
        for later in notes[i + 1 :]:
            if later["midi"] == note["midi"] and later["start"] < note["start"] + note["duration"] + 0.05:
                note["duration"] = max(0.08, later["start"] - note["start"] - 0.05)
    return notes


def pedalled(notes: list[dict], bar_seconds: float) -> list[dict]:
    """The same keystrokes with the sustain pedal down: every string rings on until its bar ends."""
    result = []
    for note in notes:
        bar_end = (int(note["start"] / bar_seconds + 1e-6) + 1) * bar_seconds
        result.append({**note, "rings": max(note["duration"], bar_end - note["start"])})
    return result


def main(samples_file: Path, songs_file: Path, output: Path) -> None:
    text = samples_file.read_text(encoding="ascii")
    samples = json.loads(text[text.index("[{") : text.rindex("]") + 1])
    warmup, waltz = json.loads(songs_file.read_text(encoding="utf-8"))
    output.mkdir(parents=True, exist_ok=True)
    render(samples, warmup["notes"], output / "warmup")
    render(samples, waltz["notes"], output / "waltz")
    render(samples, dense_piece(30), output / "dense")
    # The waltz is in 3/4 at 100 bpm, so a bar lasts 1.8 s.
    render(samples, pedalled(waltz["notes"], 1.8), output / "pedal")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("usage: render_test_audio.py SAMPLES.js SONGS.json OUTPUT_FOLDER")
    main(*map(Path, sys.argv[1:]))
