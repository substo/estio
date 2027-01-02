#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Let the user save and quit. Never signal a running editor.
source "$SCRIPT_DIR/app-target.sh"
check_running_substo restart
SUBSTO_BUILD_CONFIGURATION=debug bash "$SCRIPT_DIR/build-app.sh"
exec bash "$SCRIPT_DIR/substo" app "$@"
