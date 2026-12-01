#!/usr/bin/env bash
# The full routing fixture supplies the preceding Curator, Synthesis and companion migrations.
set -euo pipefail
export PATH="/opt/homebrew/opt/postgresql@17/bin:/usr/lib/postgresql/17/bin:$PATH"
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
exec bash "$(dirname "$0")/test-studio-ai-routing.sh"
