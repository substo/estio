"""Offline NVIDIA RE-USE inference with original weights on Apple Silicon."""
import hashlib
from pathlib import Path
import sys
import wave

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "pkg"))
import mlx.core as mx
import numpy as np
from mlx_speech.generation.reuse import REUSEEnhancer
from mlx_speech.models.reuse import load_semamba

RATE = 48000
DIGEST = "06badaf4029b297f97f7fe48d62990b48d5482608210df577354e0d4e0ed70e1"


def load():
    weights = ROOT / "model.safetensors"
    if not mx.metal.is_available() or hashlib.sha256(weights.read_bytes()).hexdigest() != DIGEST:
        raise RuntimeError("Verify the NVIDIA weights and Metal support.")
    mx.set_cache_limit(64 * 1024**2)
    mx.set_memory_limit(1536 * 1024**2)
    model = load_semamba(weights)
    # Force evaluation per layer to bound the lazy graph on small Macs.
    def forward(mag, phase):
        return model(mag, phase)
    class Layer:
        def __init__(self, block):
            self.block = block

        def __call__(self, x):
            y = self.block(x)
            mx.eval(y)
            return y

    model.TSMamba = [Layer(block) for block in model.TSMamba]
    return REUSEEnhancer(forward)


def restore(engine, samples):
    # Evaluate each overlapping window before constructing the next one.
    width = RATE // 2
    hop = width // 2
    padded = np.pad(samples, (hop, width))
    window = np.hanning(width).astype(np.float32)
    result = np.zeros_like(padded)
    for start in range(0, len(samples) + hop, hop):
        section = slice(start, start + width)
        piece = engine.enhance(mx.array(padded[section]), RATE, chunk_size_s=width / RATE)
        result[section] += np.asarray(piece) * window
    clean = result[hop:hop + len(samples)]
    if not np.isfinite(clean).all() or np.max(np.abs(clean)) < 0.001:
        raise ValueError("No usable voice output")
    return clean


if __name__ == "__main__":
    engine = load()
    if sys.argv[1:] == ["--check"]:
        noise = mx.random.normal((RATE // 2,)) * 0.05
        out = engine.enhance(noise, RATE, chunk_size_s=0.5)
        assert out.shape == noise.shape and mx.all(mx.isfinite(out)).item()
        print("Metal inference passed", mx.get_peak_memory())
    else:
        with wave.open(sys.argv[1], "rb") as source:
            if (source.getframerate(), source.getnchannels(), source.getsampwidth()) != (RATE, 1, 2):
                raise ValueError("Expected 48 kHz mono PCM")
            if not RATE // 2 <= source.getnframes() <= 60 * RATE:
                raise ValueError("Invalid take duration")
            samples = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2").astype(np.float32) / 32768
        clean = restore(engine, samples)
        with wave.open(sys.argv[2], "wb") as target:
            target.setparams((1, 2, RATE, 0, "NONE", "NONE"))
            target.writeframes((np.clip(clean, -1, 1) * 32767).astype("<i2").tobytes())
