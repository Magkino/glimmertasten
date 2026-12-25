"""Convert ByteDance's piano transcription network to model/piano.onnx for the browser.

Also writes reference results of the original Python code, against which tools/check_port.js tests the
JavaScript port. Weights: Kong et al., https://zenodo.org/records/4034264, CC BY 4.0.
"""

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime
import torch
from onnx import TensorProto, helper, numpy_helper
from piano_transcription_inference.inference import PianoTranscription
from piano_transcription_inference.models import Regress_onset_offset_frame_velocity_CRNN
from piano_transcription_inference.utilities import RegressionPostProcessor

CHECKPOINT_MD5 = "22b961b77c1878239fec963362097045"
SAMPLE_RATE = 16000
SEGMENT_SAMPLES = SAMPLE_RATE * 10
OUTPUTS = ["reg_onset_output", "reg_offset_output", "frame_output", "velocity_output"]
# Weights smaller than this stay in single precision; halving them would save next to nothing.
MIN_HALVED_WEIGHTS = 100_000
MAX_DIFFERENCE = 0.02


class TupleOutputs(torch.nn.Module):
    """ONNX has no dictionaries, so return the outputs in a fixed order."""

    def __init__(self, network: torch.nn.Module) -> None:
        super().__init__()
        self.network = network

    def forward(self, audio: torch.Tensor) -> tuple[torch.Tensor, ...]:
        outputs = self.network(audio)
        return tuple(outputs[name] for name in OUTPUTS)


def load_network(checkpoint: Path) -> torch.nn.Module:
    digest = hashlib.md5(checkpoint.read_bytes()).hexdigest()
    if digest != CHECKPOINT_MD5:
        raise SystemExit(f"Unexpected checkpoint: md5 {digest}")
    weights = torch.load(checkpoint, map_location="cpu", weights_only=False)["model"]["note_model"]
    network = Regress_onset_offset_frame_velocity_CRNN(frames_per_second=100, classes_num=88)
    missing, unexpected = network.load_state_dict(weights, strict=False)
    if missing or unexpected:
        raise SystemExit(f"Weights do not fit the network: missing {missing}, unexpected {unexpected}")
    return TupleOutputs(network).eval()


def halve_weights(path: Path) -> None:
    """Store large weights in half precision to shrink the download; they are widened again before use.

    The spectrum (STFT) tables stay as they are: rounding them raises the noise floor of the spectrogram
    and changes the detected notes.
    """
    model = onnx.load(path)
    casts = []
    for weights in list(model.graph.initializer):
        too_small = np.prod(weights.dims) < MIN_HALVED_WEIGHTS
        if weights.data_type != TensorProto.FLOAT or too_small or "stft" in weights.name:
            continue
        half = numpy_helper.from_array(numpy_helper.to_array(weights).astype(np.float16), f"{weights.name}_half")
        casts.append(helper.make_node("Cast", [half.name], [weights.name], to=TensorProto.FLOAT))
        model.graph.initializer.remove(weights)
        model.graph.initializer.append(half)
    nodes = casts + list(model.graph.node)
    del model.graph.node[:]
    model.graph.node.extend(nodes)
    onnx.checker.check_model(model)
    onnx.save(model, path)


def test_signal(seconds: float) -> np.ndarray:
    """Decaying harmonic tones, several a second: enough for the network to report plenty of notes."""
    random = np.random.default_rng(seed=1)
    audio = np.zeros(int(seconds * SAMPLE_RATE), dtype=np.float32)
    time = np.arange(SAMPLE_RATE) / SAMPLE_RATE
    for start in np.arange(0.2, seconds - 1.0, 0.23):
        frequency = 440 * 2 ** ((random.integers(40, 90) - 69) / 12)
        tone = sum(np.sin(2 * np.pi * frequency * h * time) / h**2 for h in range(1, 7))
        offset = int(start * SAMPLE_RATE)
        audio[offset : offset + SAMPLE_RATE] += (0.3 * tone * np.exp(-4 * time)).astype(np.float32)
    return audio


def reference(network: torch.nn.Module, onnx_path: Path, folder: Path) -> None:
    """Run the original code on a test signal, compare the ONNX model with it and save the results."""
    audio = test_signal(24.0)
    padded = np.pad(audio, (0, -len(audio) % SEGMENT_SAMPLES))[None, :]
    segments = PianoTranscription.enframe(None, padded, SEGMENT_SAMPLES).astype(np.float32)
    session = onnxruntime.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])

    collected = {name: [] for name in OUTPUTS}
    worst = 0.0
    for segment in segments:
        with torch.no_grad():
            expected = network(torch.from_numpy(segment[None, :]))
        actual = session.run(OUTPUTS, {"audio": segment[None, :]})
        for name, want, got in zip(OUTPUTS, expected, actual):
            worst = max(worst, float(np.abs(want.numpy() - got).max()))
            collected[name].append(want.numpy()[0])
    print(f"largest difference between the original and the ONNX model: {worst:.5f}")
    if worst > MAX_DIFFERENCE:
        raise SystemExit("The converted model does not match the original.")

    folder.mkdir(parents=True, exist_ok=True)
    rolls = {}
    for name, parts in collected.items():
        np.stack(parts).astype(np.float32).tofile(folder / f"{name}.f32")
        rolls[name] = PianoTranscription.deframe(None, np.stack(parts))
    processor = RegressionPostProcessor(100, 88, 0.3, 0.3, 0.1, 0.2)
    events, _ = processor.output_dict_to_midi_events(rolls)
    notes = [
        {"midi": e["midi_note"], "onset": float(e["onset_time"]), "offset": float(e["offset_time"])} for e in events
    ]
    if len(notes) < 20:
        raise SystemExit(f"Only {len(notes)} reference notes; the port would hardly be tested.")
    (folder / "notes.json").write_text(json.dumps(notes), encoding="utf-8")
    print(f"{len(notes)} reference notes from {len(segments)} segments")


def main(checkpoint: Path, output: Path, reference_folder: Path) -> None:
    network = load_network(checkpoint)
    output.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        network,
        (torch.zeros(1, SEGMENT_SAMPLES),),
        output,
        input_names=["audio"],
        output_names=OUTPUTS,
        opset_version=17,
        dynamo=False,
    )
    halve_weights(output)
    print(f"{output.name}: {output.stat().st_size / 1e6:.1f} MB")
    reference(network, output, reference_folder)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("usage: export_model.py CHECKPOINT OUTPUT.onnx REFERENCE_FOLDER")
    main(*map(Path, sys.argv[1:]))
