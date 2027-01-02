#!/bin/bash
# Keep the inference runtime separate from installed voice and transcription packages.
set -euo pipefail
umask 077
[[ "$(uname -sm)" == "Darwin arm64" ]] || { echo "An Apple Silicon Mac is required."; exit 1; }
home="$HOME/Library/Application Support/Estio/StudioCompanion"
mkdir -p "$home"
target="$home/reuse-v1"
if [[ -f "$target/ready" ]]; then
  exec "$target/runtime/bin/python" -I "$target/enhance.py" --check
fi
stage=$(mktemp -d "$home/.reuse.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
python3.14 -m venv "$stage/runtime"
"$stage/runtime/bin/python" -m pip install --no-cache-dir 'mlx==0.32.4' numpy safetensors
"$stage/runtime/bin/python" -m pip install --no-cache-dir --no-deps --target "$stage/pkg" \
  'https://files.pythonhosted.org/packages/16/ee/4718198d4f731efbc107e095f737d41278e9df8ceb511958dc90955abea4/mlx_speech-0.6.0-py3-none-any.whl#sha256=4ae21ffac4ab1254f36dec97b0494f0bcd675dc02e8dc9b835c80ff64c109edf'
curl -fsSL --proto '=https' --proto-redir '=https' --max-time 600 \
  https://huggingface.co/nvidia/NVIDIA-NemotronLabs-RE-USE/resolve/31f82f2efad1095034492f236e8dac9239ba713b/model.safetensors -o "$stage/model.safetensors"
cp "$(dirname "$0")/studio-voice-enhance.py" "$stage/enhance.py"
"$stage/runtime/bin/python" -I "$stage/enhance.py" --check
touch "$stage/ready"
[[ ! -e "$target" ]] || { echo "Existing installation needs review."; exit 1; }
mv "$stage" "$target"
echo "RE-USE is ready. Restart Studio Companion."
