#!/bin/bash

# Keep Linux/CI builds on their existing toolchain.
platform=$(command -p uname -s) || exit 1
if [[ "$platform" == Darwin ]]; then
    exec python3 scripts/local-heavy-work.py run "$@"
fi
shift
exec "$@"
