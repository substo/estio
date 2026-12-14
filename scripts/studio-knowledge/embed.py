"""Offline multilingual E5 encoder. The companion supplies its verified snapshot."""
import json
from pathlib import Path
import sys

import numpy as np
import onnxruntime as ort
import tokenizers
from tokenizers import Tokenizer


def main():
    if (ort.__version__, tokenizers.__version__, np.__version__) != ("1.23.2", "0.22.1", "2.2.6"):
        raise RuntimeError("Embedding runtime version differs from the profile")
    directory = Path(sys.argv[1])
    prefix = sys.argv[2]
    batch_size = int(sys.argv[3])
    texts = json.load(sys.stdin)
    if prefix not in ("query: ", "passage: ") or not 1 <= len(texts) <= 8 or not 1 <= batch_size <= 8:
        raise ValueError("Invalid embedding request")

    tokenizer = Tokenizer.from_file(str(directory / "onnx/tokenizer.json"))
    tokenizer.enable_truncation(max_length=512)
    tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    model = ort.InferenceSession(str(directory / "onnx/model.onnx"), options, providers=["CPUExecutionProvider"])
    vectors = []
    for offset in range(0, len(texts), batch_size):
        encoded = tokenizer.encode_batch([prefix + text for text in texts[offset:offset + batch_size]])
        mask = np.array([tokens.attention_mask for tokens in encoded], dtype=np.int64)
        inputs = {
            "input_ids": np.array([tokens.ids for tokens in encoded], dtype=np.int64),
            "attention_mask": mask,
            "token_type_ids": np.zeros_like(mask),
        }
        hidden, = model.run(["last_hidden_state"], {item.name: inputs[item.name] for item in model.get_inputs()})
        pooled = (hidden * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1)[:, None]
        vectors.extend((pooled / np.linalg.norm(pooled, axis=1, keepdims=True)).tolist())
    json.dump(vectors, sys.stdout, allow_nan=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
