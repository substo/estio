#!/bin/bash
# Keep the watcher outside Git so a checkout change or a failed build cannot stop it.
set -euo pipefail
umask 077
[[ $(uname -s) = Darwin && $EUID -ne 0 ]]
cd "$(dirname "$0")/../.."
node=$(command -v node)
dir="$HOME/.config/estio/backup-monitor"
label=co.estio.backup-monitor
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$dir" "$HOME/Library/LaunchAgents"
chmod 700 "$dir"
# Bundle the reviewed watcher and dependencies. Never put credentials into the bundle or plist.
node_modules/.bin/esbuild scripts/postgres/mac-monitor.ts --platform=node --format=esm --bundle \
  --banner:js='import {createRequire} from "node:module";const require=createRequire(import.meta.url);' --outfile="$dir/watch.next.mjs"
"$node" --check "$dir/watch.next.mjs"
"$node" --env-file=.env.prod --input-type=module - "$dir" <<'JS'
import { readConfig } from "./scripts/postgres/storage-config.mjs";
import { writeFileSync } from "node:fs";
const c=readConfig();
const env={STUDIO_R2_ENDPOINT:c.endpoint,STUDIO_R2_BUCKET_NAME:c.bucket,STUDIO_R2_ACCESS_KEY_ID:c.credentials.accessKeyId,
  STUDIO_R2_SECRET_ACCESS_KEY:c.credentials.secretAccessKey};
if (Object.values(env).some(v=>/['\r\n]/.test(v))) throw Error("Unsupported credential format");
writeFileSync(process.argv[2]+"/watch.next.env",Object.entries(env).map(([k,v])=>k+"='"+v+"'").join("\n")+"\n",{mode:0o600});
JS
mv "$dir/watch.next.env" "$dir/watch.env"
mv "$dir/watch.next.mjs" "$dir/watch.mjs"
python3 - "$plist" "$label" "$node" "$dir" <<'PY'
import plistlib,sys
file,label,node,d=sys.argv[1:]
with open(file,"wb") as stream:
 plistlib.dump(dict(Label=label,ProgramArguments=[node,"--env-file="+d+"/watch.env",d+"/watch.mjs"],
                  RunAtLoad=True,StartInterval=600,ProcessType="Background",WorkingDirectory=d),stream)
PY
plutil -lint "$plist"
launchctl bootout "gui/$EUID/$label" 2>/dev/null || true
launchctl bootstrap "gui/$EUID" "$plist"
