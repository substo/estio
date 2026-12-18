#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
cd -P /home/martin/estio-app
node --env-file=.env scripts/postgres/connection.cjs
NODE_ENV=production node --env-file=.env --import tsx scripts/postgres/monitor.ts
