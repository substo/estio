#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

source "$SCRIPT_DIR/app-target.sh"
SUBSTO_BUILD_CONFIGURATION="${SUBSTO_BUILD_CONFIGURATION:-debug}" bash "$SCRIPT_DIR/build-app.sh"

echo ""
echo "Substo Video is installed at $SUBSTO_TARGET"
printf 'Launch it with SUBSTO_APP_DIR=%q bash %q app\n' "$SUBSTO_TARGET" "$SCRIPT_DIR/substo"
echo "Run bash \"$SCRIPT_DIR/install.sh\" once to put the substo command on your PATH."
echo "Agents: claude mcp add substo -- \"$SUBSTO_TARGET/Contents/MacOS/substo\" mcp"
