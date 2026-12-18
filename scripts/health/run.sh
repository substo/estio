#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
cd -P /home/martin/estio-app
options=()
if [[ -f .env ]]; then options+=(--env-file=.env); fi
NODE_ENV=production exec node "${options[@]}" --import tsx scripts/health/run.ts "$1"
