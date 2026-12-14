"""Local Parakeet transcription (Apple Silicon MLX). Reused from the archived Substo editor, hardened for Studio.

usage: transcribe-local.py AUDIO OUTPUT_JSON

Runs fully offline: the model must already be in the isolated Hugging Face cache (see studio-companion-transcription-setup.sh).
It never downloads code or weights, and writes only OUTPUT_JSON.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

MODEL = "animaslabs/parakeet-tdt-0.6b-v3-mlx-4bit"


def load_model(*, offline):
    import mlx.core as mx
    import mlx.nn as nn
    from huggingface_hub import hf_hub_download
    from parakeet_mlx.utils import from_config

    config_path = hf_hub_download(MODEL, "config.json", local_files_only=offline)
    weights_path = hf_hub_download(MODEL, "model.safetensors", local_files_only=offline)
    with open(config_path, encoding="utf-8") as handle:
        config = json.load(handle)
    weights = mx.load(weights_path)
    model = from_config(config)
    nn.quantize(
        model,
        **config["quantization"],
        class_predicate=lambda path, module: f"{path}.scales" in weights,
    )
    model.load_weights(list(weights.items()))
    return model


def serialize_segments(sentences):
    return [{"start": float(part.start), "end": float(part.end), "text": part.text.strip()} for part in sentences]


def decode_audio(path, pcm, sample_rate):
    # Bound decoded media on disk. A source over the limit must fail with its tail intact.
    max_seconds = 7260
    subprocess.run([
        os.environ.get("STUDIO_FFMPEG", "ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "error",
        "-threads", "2", "-i", path, "-map", "0:a:0", "-ac", "1", "-ar", str(sample_rate),
        "-t", str(max_seconds + 1), "-f", "f32le", "pipe:1",
    ], stdout=pcm, check=True)
    total = pcm.tell() // 4
    if total > max_seconds * sample_rate:
        raise ValueError("Decoded audio exceeds the supported duration")
    return total


def transcribe(model, pcm, total, report):
    import mlx.core as mx
    import numpy as np
    from parakeet_mlx.alignment import (
        merge_longest_common_subsequence, merge_longest_contiguous,
        sentences_to_result, tokens_to_sentences,
    )
    from parakeet_mlx.audio import get_logmel
    from parakeet_mlx.parakeet import DecodingConfig

    config = model.preprocessor_config
    decoding = DecodingConfig()
    if total < config.hop_length:
        raise ValueError("Too few audio samples")

    def infer(start, end):
        pcm.seek(start * 4)
        window = np.frombuffer(pcm.read((end - start) * 4), dtype="<f4")
        return model.generate(get_logmel(mx.array(window), config), decoding_config=decoding)[0]

    started = time.monotonic()
    window = 120 * config.sample_rate
    overlap = 15 * config.sample_rate
    if total <= window:
        result = infer(0, total)
    else:
        tokens = []
        emitted = 0
        for start in range(0, total, window - overlap):
            end = min(start + window, total)
            if end - start < config.hop_length:
                break
            result = infer(start, end)
            offset = start / config.sample_rate
            for token in result.tokens:
                token.start += offset
                token.end = token.start + token.duration
            try:
                tokens = merge_longest_contiguous(tokens, result.tokens, overlap_duration=15)
            except RuntimeError:
                tokens = merge_longest_common_subsequence(tokens, result.tokens, overlap_duration=15)
            # Later windows can revise the overlap and the open sentence.
            if end < total:
                cutoff = (end - 2 * overlap) / config.sample_rate
                sentences = tokens_to_sentences(tokens, decoding.sentence)
                stable = [part for part in sentences[:-1] if part.end < cutoff]
                if len(stable) > emitted:
                    print(json.dumps({"segments": serialize_segments(stable[emitted:])}, ensure_ascii=False), flush=True)
                    emitted = len(stable)
            report("progress", started, current=end, total=total)
        result = sentences_to_result(tokens_to_sentences(tokens, decoding.sentence))
    report("inference", started, gpuPeakMb=round(mx.get_peak_memory() / 1024**2))
    return result


def main():
    if sys.argv[1:] == ["--prepare-model"]:
        load_model(offline=False)
        print("model ready")
        return
    if len(sys.argv) != 3:
        raise SystemExit("usage: transcribe-local.py AUDIO OUTPUT_JSON | --prepare-model")
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    started = time.monotonic()
    import mlx.core as mx
    if not mx.metal.is_available():
        raise RuntimeError("The Metal GPU is required for local transcription")
    mx.set_default_device(mx.gpu)
    progress_file = os.environ.get("STUDIO_PROGRESS_FILE")

    def report(phase, phase_started, **details):
        if phase != "progress":
            print(json.dumps({"phase": phase, "elapsedMs": round((time.monotonic() - phase_started) * 1000), **details}), flush=True)
            return
        if not progress_file:
            return
        try:
            percent = min(99, int(100 * details["current"] / details["total"]))
            with open(progress_file, "w", encoding="utf-8") as handle:
                json.dump({"phase": "transcribe", "percent": percent, "detail": "Transcribing on your Mac"}, handle)
        except OSError:
            pass

    with tempfile.TemporaryFile(dir=Path(sys.argv[2]).parent) as pcm:
        sample_rate = 16000
        total = decode_audio(sys.argv[1], pcm, sample_rate)
        report("audio_conversion", started, audioSeconds=total / sample_rate)
        started = time.monotonic()
        model = load_model(offline=True)
        if model.preprocessor_config.sample_rate != sample_rate:
            raise RuntimeError("The transcription model requires a different sample rate")
        mx.eval(model.parameters())
        report("model_load", started, device="metal")
        result = transcribe(model, pcm, total, report)
    output = {
        "text": result.text.strip(),
        "language": "",
        "segments": serialize_segments(result.sentences),
    }
    with open(sys.argv[2], "w", encoding="utf-8") as handle:
        json.dump(output, handle, ensure_ascii=False)


if __name__ == "__main__":
    main()
