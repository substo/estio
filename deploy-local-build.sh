#!/bin/bash

# Local Build Deployment Script
# Builds LOCALLY to avoid Server OOM/Thrashing, then uploads artifacts.

set -eo pipefail

LOCAL_DEPLOY_PLATFORM=$(command -p uname -s)
if [[ "$LOCAL_DEPLOY_PLATFORM" == Darwin ]]; then
    # Keep the original PID for the lease client and the deploy's signal traps.
    if [[ "${ESTIO_LOCAL_DEPLOY_REENTRY:-}" != "$$" ]]; then
        exec python3 scripts/local-heavy-work.py run deploy /bin/bash "$0" "$@"
    fi
    python3 scripts/local-heavy-work.py verify-deploy
    unset ESTIO_LOCAL_DEPLOY_REENTRY
fi

SERVER="root@138.199.214.117"
# Optional: run one Studio cron job once on the server after cutover (inside the lease) and print its log.
# Every release runs the Studio schedule sweep once after cutover: it wakes opted-in conversation learning for the serving revision, so the
# automatic Knowledge watch does not depend on a separately authorized recurring crontab entry. Only an explicitly requested run can fail the deploy.
CRON_RUN_REQUIRED="${DEPLOY_CRON_RUN_ONCE:+1}"
DEPLOY_CRON_RUN_ONCE="${DEPLOY_CRON_RUN_ONCE:-studio-schedules}"
case "$DEPLOY_CRON_RUN_ONCE" in ""|studio-bin-purge|studio-schedules) ;; *) echo "DEPLOY_CRON_RUN_ONCE must be studio-bin-purge or studio-schedules" >&2; exit 2 ;; esac
BASE_DIR="/home/martin"
SYMLINK_NAME="estio-app"
SYMLINK_PATH="$BASE_DIR/$SYMLINK_NAME"
BLUE_DIR="$BASE_DIR/estio-app-blue"
GREEN_DIR="$BASE_DIR/estio-app-green"
BLUE_PORT=3001
GREEN_PORT=3002
APP_NAME_PREFIX="estio-app"
SCRAPE_WORKER_APP_NAME="estio-scrape-worker"
VIEWING_RELAY_APP_NAME="estio-viewing-live-relay"
STUDIO_WORKER_APP_NAME="estio-studio-worker"
VIEWING_RELAY_DEFAULT_PORT=8788
WHATSAPP_BRIDGE_APP_NAME="estio-whatsapp-web-bridge"
WHATSAPP_BRIDGE_DEFAULT_PORT=3218
DEVICE_TUNNEL_GATEWAY_APP_NAME="estio-device-tunnel-gateway"
DEVICE_TUNNEL_GATEWAY_DEFAULT_PORT=3220
WHATSAPP_BRIDGE_SESSION_DIR_DEFAULT="$BASE_DIR/whatsapp-web-sessions"
WHATSAPP_BRIDGE_HEALTH_TIMEOUT_SECONDS="${WHATSAPP_BRIDGE_HEALTH_TIMEOUT_SECONDS:-40}"
WHATSAPP_BRIDGE_CONNECT_TIMEOUT_SECONDS="${WHATSAPP_BRIDGE_CONNECT_TIMEOUT_SECONDS:-2}"
WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS="${WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS:-300}"
WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS="${WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS:-5}"
REQUIRE_WHATSAPP_BRIDGE_READY="${REQUIRE_WHATSAPP_BRIDGE_READY:-false}"
RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAMES="estio-whatsapp-browser-call-bridge estio-whatsapp-call-bridge"
APP_REDIS_CONTAINER_NAME="${APP_REDIS_CONTAINER_NAME:-estio-redis}"
APP_REDIS_PORT="${APP_REDIS_PORT:-${REDIS_PORT:-6379}}"
LEGACY_SCRAPE_WORKER_PORT=3010
PRISMA_CLI_VERSION="${PRISMA_CLI_VERSION:-6.19.0}"
# Schema sync modes:
# - migrate-only: strict migration deploy, fail on any migration error.
# - db-push: explicitly synchronize schema with db push; Prisma will refuse destructive changes.
PRISMA_SCHEMA_SYNC_MODE="${PRISMA_SCHEMA_SYNC_MODE:-migrate-only}"

# Keep previous color process alive briefly after traffic switch to reduce abrupt cutovers.
# Only idle slots retire early. Zero skips the grace, never the ownership or socket checks.
DRAIN_SECONDS="${DRAIN_SECONDS:-900}"
[[ "$DRAIN_SECONDS" =~ ^[0-9]{1,5}$ ]] || exit 2
# Verify proxy health for this many seconds after switch. Roll back on failure.
SWITCH_SOAK_SECONDS="${SWITCH_SOAK_SECONDS:-20}"
# Token identifies this deploy so stale delayed cleanups cannot delete the live slot.
DEPLOY_TOKEN="deploy-$(date -u +%Y%m%d%H%M%S)-$RANDOM"
DEPLOY_STATE_DIR="$BASE_DIR/.deploy-state"
CURRENT_DEPLOY_TOKEN_FILE="$DEPLOY_STATE_DIR/current-deploy-token"

release_time() { printf 'RELEASE_TIMING stage=%s elapsed_s=%s epoch=%s\n' "$1" "$SECONDS" "$(date +%s)"; }
release_time start
COLD_RELEASE="${ESTIO_COLD_RELEASE:-0}"
[[ "$COLD_RELEASE" == 0 || "$COLD_RELEASE" == 1 ]] || exit 2
# Keep three samples and the busy-Mac deadline, sample more often on healthy Macs.
export DEPLOY_QUIET_POLL_SECONDS="${DEPLOY_QUIET_POLL_SECONDS:-2}"
echo "🚀 Starting LOCAL BUILD deployment to estio.co..."

# Other agents' builds/tsc and local AI jobs (Studio companion, audio models) can starve the
# guard's git/SSH probes. Wait for a quiet Mac first (bounded; see scripts/deploy-wait-quiet.py).
python3 scripts/deploy-wait-quiet.py "guarded deploy steps"

if [ ! -s Caddyfile ]; then
    echo "❌ Caddyfile is missing or empty; refusing a deployment that cannot reproduce the public routing configuration."
    exit 1
fi

# Report disk pressure without making a prebuilt upload wait for an inventory.
# The build ID and fingerprint are still mandatory before upload.
SPACE_ARGS=(--limit 8 --reclaim-cache --quick)
if [ -n "${DEPLOY_PREBUILT_BUILD_ID:-}" ]; then
    SPACE_ARGS=(--prebuilt)
fi
if ! python3 scripts/deploy-local-space.py "${SPACE_ARGS[@]}"; then
    echo "⚠️ Local disk report unavailable. Continue release checks and notify the disk coordinator."
fi

# Task worktrees belong under ~/.t3/worktrees/Estio; ~/Projects holds only the shared root and this canonical checkout.
STRAY_WORKTREES=$(git worktree list --porcelain | sed -n 's/^worktree //p' | grep -E "^$HOME/Projects/[^/]+$" | grep -vE "^$HOME/Projects/Estio(-release)?$" || true)
if [ -n "$STRAY_WORKTREES" ]; then
    echo "⚠️ Task worktrees found in ~/Projects (they belong under ~/.t3/worktrees/Estio). Close them out with the worktree closeout procedure:"
    echo "$STRAY_WORKTREES" | sed 's/^/   /'
fi

# A single committed canonical tip and server identity are mandatory before any mutation.
if [ "$PRISMA_SCHEMA_SYNC_MODE" != "migrate-only" ]; then
    echo "Only migrate-only is supported by the agent-owned release workflow." >&2; exit 1
fi
GUARD_REMOTE="python3 /usr/local/lib/estio/deploy-guard.py"
GUARD_HASH=$(shasum -a 256 scripts/deploy-server-guard.py | awk '{print $1}')
# Keep the local gate descriptor out of SSH processes that can outlive this deploy.
guard_ssh() { /usr/bin/ssh "$@" 198>&-; }
guard_ssh "$SERVER" "$GUARD_REMOTE verify-code $GUARD_HASH"
LIVE_RELEASE=$(guard_ssh "$SERVER" "$GUARD_REMOTE inspect")
LIVE_REVISION=$(printf '%s' "$LIVE_RELEASE" | node -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>process.stdout.write(JSON.parse(s).revision))')
CANDIDATE=$(node scripts/deploy-candidate.cjs "$LIVE_REVISION")
RELEASE_REVISION=$(printf '%s' "$CANDIDATE" | node -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>process.stdout.write(JSON.parse(s).revision))')
export ESTIO_DEPLOY_TOKEN="$DEPLOY_TOKEN"
LEASE_READY=$(mktemp /tmp/estio-deploy-ready.XXXXXX)
rm "$LEASE_READY"
python3 scripts/deploy-lease-client.py "$SERVER" "$DEPLOY_TOKEN" "$LIVE_REVISION" "$LEASE_READY" "$$" "$RELEASE_REVISION" &
LEASE_CLIENT_PID=$!
cleanup() {
    trap - EXIT TERM INT
    kill "$LEASE_CLIENT_PID" 2>/dev/null || true
    wait "$LEASE_CLIENT_PID" 2>/dev/null || true
    python3 -c 'from pathlib import Path; import sys; Path(sys.argv[1]).unlink(missing_ok=True)' "$LEASE_READY"
}
trap cleanup EXIT
trap 'exit 143' TERM INT
for i in $(seq 1 25); do
    [ -f "$LEASE_READY" ] && break
    kill -0 "$LEASE_CLIENT_PID" 2>/dev/null || { echo 'Deployment lease failed' >&2; exit 1; }
    sleep 1
done
[ -f "$LEASE_READY" ] || { echo 'Deployment lease timed out' >&2; exit 1; }
# Every SSH/rsync operation is supervised by the holder of the server lock.
SSH_OPTS="-o ControlMaster=no -o ControlPath=none"
ssh() { python3 scripts/deploy-ssh.py "$@" 198>&-; }
assert_release_input() {
    node scripts/deploy-candidate.cjs "$LIVE_REVISION" "$RELEASE_REVISION" "$RELEASE_REVISION" >/dev/null
    kill -0 "$LEASE_CLIENT_PID"
    if [ -n "${BUILD_SOURCE_HASH:-}" ] && [ "$(node scripts/deploy-build-fingerprint.cjs)" != "$BUILD_SOURCE_HASH" ]; then
        echo 'Source/environment changed after build' >&2; exit 1
    fi
    guard_ssh "$SERVER" "$GUARD_REMOTE check $DEPLOY_TOKEN $LIVE_REVISION"
}
assert_release_input
# Only pass a specific incident after its targeted regression check succeeds.
VERIFIED_INCIDENT="${ESTIO_TESTED_INCIDENT:--}"
[[ "$VERIFIED_INCIDENT" == "-" || "$VERIFIED_INCIDENT" =~ ^[a-z]+-[0-9]{13}$ ]] || exit 2
check_previous_handoff() {
    ssh $SSH_OPTS $SERVER python3 - admit < scripts/web-slot.py
}
check_previous_handoff
# Read-only production diagnostics, captured while this release holds the lease (opt out with DEPLOY_DIAGNOSTICS=0). Never fails the deploy.
if [ "${DEPLOY_DIAGNOSTICS:-1}" != "0" ]; then
    echo "🩺 Capturing production diagnostics (PM2, app error log, cron, kernel, Caddy)..."
    ssh $SSH_OPTS $SERVER /bin/bash -s <<'DIAGNOSTICS' 2>&1 | tee "/tmp/deploy-diagnostics-$RELEASE_REVISION.log" || true
redact() { grep -viE 'token|secret|passw|api[_-]?key|authorization|bearer|cookie|DATABASE_URL|DIRECT_URL' | cut -c1-400; }
echo "== uptime/memory"; uptime; free -m | head -2
echo "== pm2 (name status restarts uptimeMin memMB)"
pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{for(const p of JSON.parse(s))console.log(p.name,p.pm2_env.status,"restarts="+p.pm2_env.restart_time,"unstable="+p.pm2_env.unstable_restarts,"upMin="+Math.round((Date.now()-p.pm2_env.pm_uptime)/60000),"memMB="+Math.round((p.monit?.memory||0)/1048576))}catch(e){console.log("pm2 unreadable")}})'
echo "== live app error log tails (last 200 lines each, filtered)"
for log in $(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{for(const p of JSON.parse(s))if(/^estio-app/.test(p.name)&&p.pm2_env.status==="online")console.log(p.pm2_env.pm_err_log_path)}catch(e){}})'); do
  echo "-- $(basename "$log")"; tail -n 200 "$log" 2>/dev/null | redact
done
echo "== matching error signatures in app logs (last 40)"
for log in $(ls -t "$HOME"/.pm2/logs/estio-app*-error*.log /home/martin/.pm2/logs/estio-app*-error*.log 2>/dev/null | head -2); do
  grep -nE 'ECONN|ETIMEDOUT|EADDR|ERR_|out of memory|heap|SIGKILL|SIGTERM|uncaught|unhandled|\[process\]|loopLag|Command outcome|timeout' "$log" | tail -40 | redact
done
echo "== process log lines (event-loop lag / memory), last 30"
grep -h "\[process\] pid=" /home/martin/.pm2/logs/estio-app*-out*.log 2>/dev/null | tail -30
echo "== kernel OOM / kills"; dmesg -T 2>/dev/null | grep -iE 'out of memory|oom-kill|killed process' | tail -5
echo "== Caddy errors, last 10h (last 40)"; journalctl -u caddy --since "10 hours ago" --no-pager 2>/dev/null | grep -iE '"level":"error"|502|dial tcp|timeout|no healthy' | tail -40 | cut -c1-300
echo "== cron entries (root, martin; schedule lines only)"
for user in root martin; do echo "-- $user"; crontab -l -u $user 2>/dev/null | grep -vE '^\s*(#|$)' | grep -E '^[0-9*/,-]+ ' | redact; done
ls /etc/cron.d 2>/dev/null | head -20
DIAGNOSTICS
fi
./scripts/backup.sh

# Check the root filesystem again just before replacing the inactive slot.
check_server_disk() {
    ssh $SSH_OPTS $SERVER /bin/bash -s -- "$1" <<'DISKCHECK'
    set -euo pipefail
    if [ "$1" = "--trim-cache" ]; then
        NPM_CACHE_KB=$(du -sk /root/.npm/_cacache 2>/dev/null | cut -f1 || echo 0)
        if [ "${NPM_CACHE_KB:-0}" -gt 3145728 ]; then
            echo "🧹 npm cache exceeds 3 GiB; cleaning..."
            npm cache clean --force >/dev/null 2>&1 || true
        fi
    fi
    AVAIL_KB=$(df -Pk / | awk 'NR==2 {print $4}')
    if [[ ! "$AVAIL_KB" =~ ^[0-9]+$ ]]; then
        echo "Could not measure free space on the server root disk." >&2
        exit 1
    fi
    if [ "$AVAIL_KB" -lt 3145728 ]; then
        echo "❌ Less than 3 GiB free on the server root disk. Free disk space before deploying."
        df -h /
        exit 1
    fi
DISKCHECK
}

check_server_disk --trim-cache

echo "🔎 Ensuring local Redis dependency is available..."
ssh $SSH_OPTS $SERVER /bin/bash -s << ENDSSH
    set -euo pipefail
    APP_REDIS_CONTAINER_NAME="$APP_REDIS_CONTAINER_NAME"
    APP_REDIS_PORT="$APP_REDIS_PORT"

    redis_ping() {
        if command -v redis-cli >/dev/null 2>&1; then
            redis-cli -h 127.0.0.1 -p "\$APP_REDIS_PORT" ping 2>/dev/null | grep -Fxq PONG
            return
        fi

        if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -Fxq "\$APP_REDIS_CONTAINER_NAME"; then
            docker exec "\$APP_REDIS_CONTAINER_NAME" redis-cli ping 2>/dev/null | grep -Fxq PONG
            return
        fi

        if command -v node >/dev/null 2>&1; then
            APP_REDIS_PORT="\$APP_REDIS_PORT" node <<'NODE'
const net = require("net");
const port = Number(process.env.APP_REDIS_PORT || 6379);
const socket = net.createConnection({ host: "127.0.0.1", port });
let data = "";
const timeout = setTimeout(() => {
    socket.destroy();
    process.exit(1);
}, 2000);
socket.on("connect", () => socket.write("*1\r\n$4\r\nPING\r\n"));
socket.on("data", (chunk) => {
    data += chunk.toString("utf8");
    if (data.includes("PONG")) {
        clearTimeout(timeout);
        socket.end();
        process.exit(0);
    }
});
socket.on("error", () => {
    clearTimeout(timeout);
    process.exit(1);
});
socket.on("close", () => {
    clearTimeout(timeout);
    process.exit(data.includes("PONG") ? 0 : 1);
});
NODE
            return
        fi

        return 1
    }

    if redis_ping; then
        echo "✅ Redis is reachable on 127.0.0.1:\$APP_REDIS_PORT."
        exit 0
    fi

    if ! command -v docker >/dev/null 2>&1; then
        echo "❌ Redis is not reachable on 127.0.0.1:\$APP_REDIS_PORT and Docker is unavailable to start \$APP_REDIS_CONTAINER_NAME."
        exit 1
    fi

    if docker ps -a --format '{{.Names}}' | grep -Fxq "\$APP_REDIS_CONTAINER_NAME"; then
        if ! docker ps --format '{{.Names}}' | grep -Fxq "\$APP_REDIS_CONTAINER_NAME"; then
            echo "🔄 Starting existing app Redis container \$APP_REDIS_CONTAINER_NAME"
            docker start "\$APP_REDIS_CONTAINER_NAME" >/dev/null
        fi
    else
        echo "🔄 Starting app Redis container \$APP_REDIS_CONTAINER_NAME on 127.0.0.1:\$APP_REDIS_PORT"
        docker run -d --name "\$APP_REDIS_CONTAINER_NAME" --restart unless-stopped -p "127.0.0.1:\$APP_REDIS_PORT:6379" redis:alpine >/dev/null
    fi

    if redis_ping; then
        echo "✅ App Redis dependency is healthy."
    else
        echo "❌ Redis container/process exists but did not answer PING on 127.0.0.1:\$APP_REDIS_PORT."
        exit 1
    fi
ENDSSH

# Step 0: Determine Active/Target Slots
echo "🔍 Checking server state..."
CURRENT_SYMLINK_COLOR=$(ssh $SSH_OPTS $SERVER "if [ -L '$SYMLINK_PATH' ]; then LINK=\$(readlink '$SYMLINK_PATH'); if [[ \"\$LINK\" == *'-blue'* ]]; then echo blue; elif [[ \"\$LINK\" == *'-green'* ]]; then echo green; else echo none; fi; else echo none; fi")
CURRENT_CADDY_PORT=$(ssh $SSH_OPTS $SERVER "if [ -f /etc/caddy/Caddyfile ]; then grep -Eo 'reverse_proxy[[:space:]]+localhost:(3001|3002)' /etc/caddy/Caddyfile | head -n1 | sed -E 's/.*:([0-9]+)/\\1/' || true; fi")

if [ "$CURRENT_CADDY_PORT" = "$BLUE_PORT" ]; then
    CURRENT_COLOR="blue"
elif [ "$CURRENT_CADDY_PORT" = "$GREEN_PORT" ]; then
    CURRENT_COLOR="green"
else
    CURRENT_COLOR="$CURRENT_SYMLINK_COLOR"
fi

if [ "$CURRENT_COLOR" != "$CURRENT_SYMLINK_COLOR" ]; then
    echo "⚠️  Detected slot mismatch (symlink=$CURRENT_SYMLINK_COLOR, caddy_port=$CURRENT_CADDY_PORT). Using caddy-derived active slot: $CURRENT_COLOR"
fi

case "$CURRENT_COLOR" in
    blue)
        ACTIVE_DIR=$BLUE_DIR
        ACTIVE_COLOR="blue"
        ACTIVE_PORT=$BLUE_PORT
        TARGET_DIR=$GREEN_DIR
        TARGET_COLOR="green"
        TARGET_PORT=$GREEN_PORT
        echo "🔵 Active: BLUE:${BLUE_PORT} -> 🟢 Target: GREEN:${GREEN_PORT}"
        ;;
    green)
        ACTIVE_DIR=$GREEN_DIR
        ACTIVE_COLOR="green"
        ACTIVE_PORT=$GREEN_PORT
        TARGET_DIR=$BLUE_DIR
        TARGET_COLOR="blue"
        TARGET_PORT=$BLUE_PORT
        echo "🟢 Active: GREEN:${GREEN_PORT} -> 🔵 Target: BLUE:${BLUE_PORT}"
        ;;
    *)
        ACTIVE_DIR=""
        ACTIVE_COLOR="none"
        ACTIVE_PORT=""
        TARGET_DIR=$BLUE_DIR
        TARGET_COLOR="blue"
        TARGET_PORT=$BLUE_PORT
        echo "⚪ Active: NONE -> 🔵 Target: BLUE:${BLUE_PORT}"
        ;;
esac

# Opt-in releases can limit runtime changes to the web app and viewing relay.
DEPLOY_RUNTIME_SCOPE="${DEPLOY_RUNTIME_SCOPE:-all}"
case "$DEPLOY_RUNTIME_SCOPE" in
    all|web-viewing|web-viewing-scrape) ;;
    *) echo "❌ Invalid DEPLOY_RUNTIME_SCOPE"; exit 1 ;;
esac

# Step 1: LOCAL BUILD
echo "🏗️  Building LOCALLY (Bypassing Server Limits)..."
# Ensure we have dependencies
if [ ! -d "node_modules" ]; then
    echo "📦 Installing Local Dependencies..."
    npm install --legacy-peer-deps
fi

# Create Production Env File for Build & Deploy
# Check for .env.prod
if [ ! -f .env.prod ]; then
    echo "❌ Error: .env.prod file not found!"
    echo "Please create .env.prod with production secrets before deploying."
    exit 1
fi

echo "✅ Found .env.prod"

# Studio activates only when .env.prod names a Substo host. Its server-held secrets
# then come from a second owner-only overlay; refuse to build without it.
SERVER_SECRET_ENV_FILE="${SERVER_SECRET_ENV_FILE:-/root/.config/estio/whatsapp-session-auth-node.env}"
STUDIO_SECRET_ENV_FILE="${STUDIO_SECRET_ENV_FILE:-/root/.config/estio/studio.env}"
STUDIO_ACTIVATION=$(node -e 'const v=require("node:fs").readFileSync(".env.prod","utf8").split(/\r?\n/).map(l=>l.match(/^\s*(?:export\s+)?SUBSTO_APP_HOSTS=(.*)$/)).filter(Boolean).pop()?.[1]?.trim().replace(/^[\x27"]|[\x27"]$/g,"");process.stdout.write(v?"1":"")')
if [ -n "$STUDIO_ACTIVATION" ]; then
    echo "🎬 SUBSTO_APP_HOSTS is set; checking the server Studio secret overlay..."
    ssh $SSH_OPTS $SERVER /bin/bash -s -- "$STUDIO_SECRET_ENV_FILE" <<'STUDIO_ENV_CHECK'
    set -euo pipefail
    studio_env="$1"
    if [ ! -f "$studio_env" ] || [ -L "$studio_env" ]; then
        echo "❌ Studio secret overlay is missing on the server."
        exit 1
    fi
    if [ $(( 0$(stat -c %a "$studio_env") & 077 )) -ne 0 ]; then
        echo "❌ Studio secret overlay must be owner-only (chmod 600)."
        exit 1
    fi
    missing=""
    for key in STUDIO_SECRETS_KEY STUDIO_SECRETS_KEY_ID \
        SUBSTO_CLERK_PUBLISHABLE_KEY SUBSTO_CLERK_SECRET_KEY CLERK_ENCRYPTION_KEY; do
        grep -Eq "^[[:space:]]*(export[[:space:]]+)?${key}=[^[:space:]]" "$studio_env" || missing="$missing $key"
    done
    if [ -n "$missing" ]; then
        echo "❌ Studio secret overlay lacks:$missing"
        exit 1
    fi
    echo "✅ Studio secret overlay present (owner-only, required keys set)"
STUDIO_ENV_CHECK
fi

BUILD_SOURCE_HASH=$(node scripts/deploy-build-fingerprint.cjs)
if [ -n "${DEPLOY_PREBUILT_BUILD_ID:-}" ]; then
    if [ "$(cat .next/BUILD_ID 2>/dev/null)" != "$DEPLOY_PREBUILT_BUILD_ID" ] || \
       [ "$(cat .next/estio-source.sha256 2>/dev/null)" != "$BUILD_SOURCE_HASH" ] || \
       [ ! -d .next/server ] || [ ! -d .next/static ]; then
        echo "❌ Prebuilt artifact does not match the requested build or current source/environment."
        exit 1
    fi
    echo "✅ Reusing verified build $DEPLOY_PREBUILT_BUILD_ID (source/environment fingerprint matched)"
else
    # The lease is held and is heartbeated independently; wait again so the build starts quiet.
    python3 scripts/deploy-wait-quiet.py "the build"
    echo "⚡ Running Next.js Build..."
    ESTIO_RELEASE_BUILD=1 npm run build
    if [ "$(node scripts/deploy-build-fingerprint.cjs)" != "$BUILD_SOURCE_HASH" ]; then
        echo "❌ Source or environment changed during build."
        exit 1
    fi
fi
BUILD_ID=$(cat .next/BUILD_ID)
[[ "$BUILD_ID" =~ ^[A-Za-z0-9_-]{1,128}$ ]] || exit 1
release_time build_ready

# Include revision links only. The owner feed accepts them only for this exact
# artifact after publication. A missing graph leaves ancestry unknown.
if ! node scripts/dearbuild-release-graph.cjs "$RELEASE_REVISION"; then
    rm -f .next/dearbuild-parents.json
    echo "DearBuild ancestry unavailable. Only exact published revisions can be confirmed."
fi

check_server_disk --check-only

# Recheck canonical/live ancestry and exact build inputs before slot deletion.
assert_release_input

# Step 2: Prepare Target Directory
echo "📁 Preparing target directory ($TARGET_DIR)..."
# A skipped worker may still have its kernel cwd in the inactive slot.
# Refuse to erase its files unless this release also restarts that worker.
check_previous_handoff
# Keep the gate closed across deployment, failure and rollback. Opening is
# a separate operator action after acceptance. Never retain a challenge.
review_admission() {
    ssh $SSH_OPTS $SERVER python3 - "$1" "$DEPLOY_TOKEN" "$LIVE_REVISION" < scripts/deploy-review-admission.py
}
review_admission close
ssh $SSH_OPTS $SERVER /bin/bash -s -- "$TARGET_DIR" "$DEPLOY_RUNTIME_SCOPE" "$SCRAPE_WORKER_APP_NAME" "$STUDIO_WORKER_APP_NAME" <<'WORKER_PREFLIGHT'
    set -euo pipefail
    target_dir="$1"
    runtime_scope="$2"
    worker_name="$3"
    studio_worker_name="$4"
    # No release may erase an active CRM worker or a web slot still draining.
    target_color=${target_dir##*-}
    if [[ -f /home/martin/estio-app/.next/legacy-crm ]]; then
        echo 'Previous legacy queue handoff is still in progress.' >&2
        exit 1
    fi
    if [[ -f "$target_dir/scripts/crm-deploy.sh" ]]; then
        bash "$target_dir/scripts/crm-deploy.sh" remove "$target_dir"
    fi
    if pm2 describe "estio-app-$target_color" >/dev/null 2>&1; then
        guard=/home/martin/estio-app/scripts/web-slot.py
        # A failed first cutover can leave a new, queue-free candidate.
        if [[ ! -f "$guard" && -f "$target_dir/scripts/web-slot.py" ]]; then
            guard="$target_dir/scripts/web-slot.py"
        fi
        if [[ ! -f "$guard" ]]; then
            echo 'Wait for the previous legacy slot drain before replacing its files.' >&2
            exit 1
        fi
        python3 "$guard" idle "$target_color"
        pm2 delete "estio-app-$target_color"
    fi
    # The Studio worker drains on SIGTERM and its job leases recover, so it is
    # stopped here before replacing its files; configured Studio must pass the
    # pre-cutover worker readiness gate in every scope.
    for studio_pid in $(pm2 pid "$studio_worker_name" 2>/dev/null || true); do
        case "$studio_pid" in ''|*[!0-9]*|0) continue ;; esac
        if [ "$(readlink -f "/proc/$studio_pid/cwd" || true)" = "$target_dir" ]; then
            echo "🎬 Stopping Studio worker before replacing its release files..."
            pm2 stop "$studio_worker_name"
            break
        fi
    done
    for worker_pid in $(pm2 pid "$worker_name"); do
        case "$worker_pid" in ''|*[!0-9]*|0) continue ;; esac
        worker_cwd=$(readlink -f "/proc/$worker_pid/cwd" || true)
        if [ "$worker_cwd" = "$target_dir" ]; then
            if [ "$runtime_scope" = "web-viewing" ]; then
                echo "❌ Scrape worker still uses the target slot. Select web-viewing-scrape to restart it safely."
                exit 1
            fi
            echo "🧠 Stopping scrape worker before replacing its release files..."
            pm2 stop "$worker_name"
            break
        fi
    done
WORKER_PREFLIGHT
# Step 3: Upload Code + Artifacts
# Compare against the idle slot. Never update it in place or hard-link a running tree.
BASIS=$(ssh $SSH_OPTS $SERVER python3 - prepare "$TARGET_COLOR" "$LIVE_REVISION" < scripts/deploy-slot.py)
COPY_ARGS=()
if [[ "$BASIS" == basis && "$COLD_RELEASE" == 0 ]]; then
    COPY_ARGS=("--copy-dest=$TARGET_DIR")
fi
release_time upload_start
echo "📦 Uploading Pre-Built Artifacts to $TARGET_COLOR slot (basis=$BASIS, cold=$COLD_RELEASE)..."
rsync -acz --stats "${COPY_ARGS[@]}" -e "python3 scripts/deploy-ssh.py $SSH_OPTS" \
           --exclude='.next/estio-draining' \
           --exclude='.next/estio-published' \
           --exclude='.next/cache' \
           --exclude='node_modules' \
           --exclude='node_modules_trash' \
           --exclude='node_modules_bak' \
           --exclude='node_modules_old' \
           --exclude='.next_bak' \
           --exclude='Down-Town-Cyprus-Website-Redesign' \
           --exclude='video-editor/' \
           --exclude='SIMRelay/' \
           --exclude='next-env.d.ts' \
           --exclude='__pycache__/' \
           --exclude='.git' \
           --exclude='.env*' \
           --exclude='.DS_Store' \
           --exclude='*.tsbuildinfo' \
           --exclude='gcp-kms-credentials.json' \
           --exclude='*.log' \
           --exclude='debug*.ts' \
           --exclude='check_*.py' \
           --exclude='check_*.js' \
           --exclude='*.bak' \
           --exclude='SIMRelay/simrelay-android/.gradle/' \
           --exclude='SIMRelay/simrelay-android/.idea/' \
           --exclude='SIMRelay/simrelay-android/app/build/' \
           --exclude='tmp/' \
           --exclude='documentation/' \
            ./ "$SERVER:$TARGET_DIR.incoming/" 198>&-
release_time upload_complete
assert_release_input
ssh $SSH_OPTS $SERVER python3 - promote "$TARGET_COLOR" "$LIVE_REVISION" "$BUILD_ID" "$BUILD_SOURCE_HASH" "$COLD_RELEASE" < scripts/deploy-slot.py

# Step 4: Configure Env
echo "🔧 Setting up environment variables..."
# Upload the env file directly via SSH pipe (more robust with multiplexing)
ssh $SSH_OPTS $SERVER "cat > $TARGET_DIR/.env" < .env.prod
# Settings KMS uses its own credential so the WhatsApp overlay can own ADC.
# A local source is needed only to install a credential. Normal deploys reuse the server file.
KMS_CREDENTIALS_TARGET=$(node -e 'const v=require("node:fs").readFileSync(".env.prod","utf8").split(/\r?\n/).map(l=>l.match(/^\s*(?:export\s+)?GCP_KMS_CREDENTIALS_FILE=(.*)$/)).filter(Boolean).pop()?.[1]?.trim().replace(/^[\x27"]|[\x27"]$/g,"");process.stdout.write(v||"")')
if [ -n "$KMS_CREDENTIALS_TARGET" ] || [ -n "${ESTIO_KMS_CREDENTIALS_SOURCE:-}" ]; then
    if ! [[ "$KMS_CREDENTIALS_TARGET" =~ ^/root/[a-zA-Z0-9._-]+\.json$ ]]; then
        echo "❌ GCP_KMS_CREDENTIALS_FILE in .env.prod must name a JSON file directly under /root."
        exit 1
    fi
    KMS_CREDENTIAL_CHECK='try {
        const { type, client_email, private_key } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
        if (type !== "service_account" || !client_email || !private_key) process.exit(1);
    } catch { process.exit(1); }'
    if [ -n "${ESTIO_KMS_CREDENTIALS_SOURCE:-}" ]; then
        if ! node -e "$KMS_CREDENTIAL_CHECK" "$ESTIO_KMS_CREDENTIALS_SOURCE"; then
            echo "❌ ESTIO_KMS_CREDENTIALS_SOURCE is not a readable service-account credential file."
            exit 1
        fi
        echo "🔑 Installing the settings KMS service-account credential..."
        ssh $SSH_OPTS $SERVER "set -e; umask 077; tmp=\$(mktemp '$KMS_CREDENTIALS_TARGET.XXXXXX'); trap 'rm -f -- \"\$tmp\"' EXIT; cat > \"\$tmp\"; chown root:root \"\$tmp\"; chmod 600 \"\$tmp\"; mv -- \"\$tmp\" '$KMS_CREDENTIALS_TARGET'" < "$ESTIO_KMS_CREDENTIALS_SOURCE"
    fi
    if ! ssh $SSH_OPTS $SERVER "test -f '$KMS_CREDENTIALS_TARGET' && node -e '$KMS_CREDENTIAL_CHECK' '$KMS_CREDENTIALS_TARGET'"; then
        echo "❌ The server settings KMS credential is missing, unreadable, or not service-account JSON."
        exit 1
    fi
    echo "✅ Server settings KMS credential verified."
fi
# One atomic merge; a key present in both overlays is rejected rather than overridden.
ssh $SSH_OPTS $SERVER /bin/bash -s -- "$TARGET_DIR" "$SERVER_SECRET_ENV_FILE" "$STUDIO_SECRET_ENV_FILE" "$STUDIO_ACTIVATION" <<'MERGE_SECRET_ENV'
    set -euo pipefail
    target_dir="$1"
    server_env="$2"
    studio_env="$3"
    studio_activation="$4"
    # Runtime passwords stay on the host. Missing configuration must never select the old database.
    overlays=(/root/.config/estio/postgres/runtime.env)
    if [ -f "$server_env" ]; then overlays+=("$server_env"); fi
    if [ -n "$studio_activation" ]; then
        if [ ! -f "$studio_env" ]; then echo "❌ Studio secret overlay disappeared before merge."; exit 1; fi
        overlays+=("$studio_env")
    fi
    if [ "${#overlays[@]}" -gt 0 ]; then
        node "$target_dir/scripts/ops/merge-secret-env.js" "$target_dir/.env" "${overlays[@]}" --runtime-owner
    fi
    (cd "$target_dir" && node --env-file=.env scripts/postgres/connection.cjs)
MERGE_SECRET_ENV
# The settings KMS location must survive the overlay merge exactly as .env.prod sets it.
for KMS_KEY in GCP_KMS_KEY_PATH GCP_KMS_CREDENTIALS_FILE; do
    KMS_EXPECTED=$(KMS_KEY="$KMS_KEY" node -e 'const k=process.env.KMS_KEY;const v=require("node:fs").readFileSync(".env.prod","utf8").split(/\r?\n/).map(l=>l.match(new RegExp("^\\s*(?:export\\s+)?"+k+"=(.*)$"))).filter(Boolean).pop()?.[1]?.trim().replace(/^[\x27"]|[\x27"]$/g,"");process.stdout.write(v||"")')
    KMS_ACTUAL=$(ssh $SSH_OPTS $SERVER "grep -E '^(export )?$KMS_KEY=' $TARGET_DIR/.env | tail -n1" | node -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>process.stdout.write(s.trim().replace(/^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=/,"").trim().replace(/^[\x27"]|[\x27"]$/g,"")))')
    if [ -n "$KMS_EXPECTED" ] && [ "$KMS_ACTUAL" != "$KMS_EXPECTED" ]; then
        echo "❌ $KMS_KEY on the server differs from .env.prod after the secret overlay merge; a server overlay overrides it."; exit 1
    fi
done

# Step 4.5: Ensure Log Rotation is Configured
echo "🔄 Verifying Log Rotation Configuration..."
# The staged transfer already includes this script.
ssh $SSH_OPTS $SERVER "bash $TARGET_DIR/scripts/setup-log-rotation.sh"

assert_release_input
review_admission check

# Step 5: Install Production Deps & Schema Sync
release_time dependencies_start
echo "📦 Installing Production Dependencies on Server..."
echo "🗄️  Applying Prisma schema sync mode: $PRISMA_SCHEMA_SYNC_MODE (CLI $PRISMA_CLI_VERSION)"
ssh $SSH_OPTS $SERVER /bin/bash -s << ENDSSH
    set -euo pipefail
    TARGET_DIR="$TARGET_DIR"
    PRISMA_CLI_VERSION="$PRISMA_CLI_VERSION"
    PRISMA_SCHEMA_SYNC_MODE="$PRISMA_SCHEMA_SYNC_MODE"

    cd "\$TARGET_DIR"
    python3 scripts/deploy-deps.py "\$PRISMA_CLI_VERSION"
    echo "RELEASE_TIMING stage=dependencies_ready epoch=\$(date +%s)"

    ESTIO_DEPLOY_TOKEN="$DEPLOY_TOKEN" ESTIO_LIVE_REVISION="$LIVE_REVISION" node --env-file=.env --import tsx scripts/settings/recover-retirement-migration.ts --apply

    case "\$PRISMA_SCHEMA_SYNC_MODE" in
        migrate-only)
            (
                set -a
                . /root/.config/estio/postgres/migrate.env
                set +a
                node -e 'const u=new URL(process.env.DIRECT_URL);if(u.protocol!=="postgresql:"||u.host!=="127.0.0.1:5432"||u.pathname!=="/estio"||u.username!=="estio_owner"||u.searchParams.has("host"))process.exit(1)'
                npx prisma@"\$PRISMA_CLI_VERSION" migrate deploy
            )
            ;;
        db-push)
            npx prisma@"\$PRISMA_CLI_VERSION" db push --skip-generate
            ;;
        *)
            echo "❌ Unknown PRISMA_SCHEMA_SYNC_MODE='\$PRISMA_SCHEMA_SYNC_MODE'."
            echo "   Allowed: migrate-only | db-push"
            exit 1
            ;;
    esac
ENDSSH

# Optional approved cutover pause: artifacts and migrations are staged, no candidate starts.
# In another operator shell freeze/copy/reverify, then install the receipt to release this gate.
if [[ "${STUDIO_MERGE_COPY_WAIT_SECONDS:-0}" != "0" ]]; then
    [[ "$STUDIO_MERGE_COPY_WAIT_SECONDS" =~ ^[0-9]+$ ]] && (( STUDIO_MERGE_COPY_WAIT_SECONDS <= 3600 )) || exit 1
    echo "Studio copy gate waiting in $TARGET_DIR (no candidate runtime started)."
    ssh $SSH_OPTS $SERVER /bin/bash -s -- "$TARGET_DIR" "$STUDIO_MERGE_COPY_WAIT_SECONDS" <<'STUDIO_COPY_WAIT'
set -euo pipefail
cd "$1"
set -a; . ./.env; set +a
deadline=$((SECONDS + $2))
until NODE_ENV=production node_modules/.bin/tsx -e 'import { assertStudioMergeReady } from "./lib/studio/merge-gate"; assertStudioMergeReady()' >/dev/null 2>&1; do
    (( SECONDS < deadline )) || { echo 'Copy verification gate timed out; old runtime retained.' >&2; exit 1; }
    sleep 5
done
STUDIO_COPY_WAIT
fi

release_time schema_ready
# Step 6: Runtime-Safe Blue/Green Switch
TARGET_APP_NAME="${APP_NAME_PREFIX}-${TARGET_COLOR}"
if [[ "$ACTIVE_COLOR" == "none" ]]; then
    ACTIVE_APP_NAME=""
else
    ACTIVE_APP_NAME="${APP_NAME_PREFIX}-${ACTIVE_COLOR}"
fi

assert_release_input
review_admission check
echo "🔄 Switching live with health-checked runtime cutover..."
ssh $SSH_OPTS $SERVER bash << ENDSSH
    set -euo pipefail

    DEPLOY_RUNTIME_SCOPE="$DEPLOY_RUNTIME_SCOPE"
    TARGET_APP_NAME="$TARGET_APP_NAME"
    TARGET_PORT="$TARGET_PORT"
    TARGET_DIR="$TARGET_DIR"
    SYMLINK_PATH="$SYMLINK_PATH"
    ACTIVE_APP_NAME="$ACTIVE_APP_NAME"
    ACTIVE_PORT="$ACTIVE_PORT"
    ACTIVE_DIR="$ACTIVE_DIR"
    ACTIVE_COLOR="$ACTIVE_COLOR"
    SCRAPE_WORKER_APP_NAME="$SCRAPE_WORKER_APP_NAME"
    VIEWING_RELAY_APP_NAME="$VIEWING_RELAY_APP_NAME"
    STUDIO_WORKER_APP_NAME="$STUDIO_WORKER_APP_NAME"
    VIEWING_RELAY_DEFAULT_PORT="$VIEWING_RELAY_DEFAULT_PORT"
    WHATSAPP_BRIDGE_APP_NAME="$WHATSAPP_BRIDGE_APP_NAME"
    WHATSAPP_BRIDGE_DEFAULT_PORT="$WHATSAPP_BRIDGE_DEFAULT_PORT"
    DEVICE_TUNNEL_GATEWAY_APP_NAME="$DEVICE_TUNNEL_GATEWAY_APP_NAME"
    DEVICE_TUNNEL_GATEWAY_DEFAULT_PORT="$DEVICE_TUNNEL_GATEWAY_DEFAULT_PORT"
    WHATSAPP_BRIDGE_SESSION_DIR_DEFAULT="$WHATSAPP_BRIDGE_SESSION_DIR_DEFAULT"
    WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS="$WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS"
    WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS="$WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS"
    REQUIRE_WHATSAPP_BRIDGE_READY="$REQUIRE_WHATSAPP_BRIDGE_READY"
    RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAMES="$RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAMES"
    BLUE_PORT="$BLUE_PORT"
    GREEN_PORT="$GREEN_PORT"
    LEGACY_SCRAPE_WORKER_PORT="$LEGACY_SCRAPE_WORKER_PORT"
    DRAIN_SECONDS="$DRAIN_SECONDS"
    SWITCH_SOAK_SECONDS="$SWITCH_SOAK_SECONDS"
    DEPLOY_TOKEN="$DEPLOY_TOKEN"
    DEPLOY_STATE_DIR="$DEPLOY_STATE_DIR"
    CURRENT_DEPLOY_TOKEN_FILE="$CURRENT_DEPLOY_TOKEN_FILE"
    VERIFY_SAVED_SETTINGS="${DEPLOY_VERIFY_SAVED_SETTINGS:+1}"
    CRON_RUN_ONCE="$DEPLOY_CRON_RUN_ONCE"
    CRON_RUN_REQUIRED="$CRON_RUN_REQUIRED"

    mkdir -p "\$DEPLOY_STATE_DIR"

    # After the traffic switch, a failing optional runtime must not skip the
    # old-slot drain or pm2 save: record it and fail once the deploy is complete.
    POST_CUTOVER_FAILURES=""
    record_post_cutover_failure() {
        POST_CUTOVER_FAILURES="\$POST_CUTOVER_FAILURES; \$1"
        echo "❌ \$1 (recorded: the deploy finishes its drain and pm2 save, then fails)"
    }

    VIEWING_RELAY_PORT="\$VIEWING_RELAY_DEFAULT_PORT"
    if [ -f "\$TARGET_DIR/.env" ]; then
        RAW_VIEWING_RELAY_PORT=\$(grep -E '^VIEWING_SESSION_RELAY_PORT=' "\$TARGET_DIR/.env" | tail -n1 | sed -E 's/^[^=]+=//' | tr -d "'\"" | tr -d '[:space:]' || true)
        if [[ "\$RAW_VIEWING_RELAY_PORT" =~ ^[0-9]+$ ]]; then
            VIEWING_RELAY_PORT="\$RAW_VIEWING_RELAY_PORT"
        fi
    fi

    WHATSAPP_BRIDGE_PORT="\$WHATSAPP_BRIDGE_DEFAULT_PORT"
    if [ -f "\$TARGET_DIR/.env" ]; then
        RAW_WHATSAPP_BRIDGE_PORT=\$(grep -E '^WHATSAPP_WEB_BRIDGE_PORT=' "\$TARGET_DIR/.env" | tail -n1 | sed -E 's/^[^=]+=//' | tr -d "'\"" | tr -d '[:space:]' || true)
        if [[ "\$RAW_WHATSAPP_BRIDGE_PORT" =~ ^[0-9]+$ ]]; then
            WHATSAPP_BRIDGE_PORT="\$RAW_WHATSAPP_BRIDGE_PORT"
        fi
    fi

    DEVICE_TUNNEL_GATEWAY_PORT="\$DEVICE_TUNNEL_GATEWAY_DEFAULT_PORT"
    if [ -f "\$TARGET_DIR/.env" ]; then
        RAW_DEVICE_TUNNEL_GATEWAY_PORT=\$(grep -E '^DEVICE_TUNNEL_GATEWAY_PORT=' "\$TARGET_DIR/.env" | tail -n1 | sed -E 's/^[^=]+=//' | tr -d "'\"" | tr -d '[:space:]' || true)
        if [[ "\$RAW_DEVICE_TUNNEL_GATEWAY_PORT" =~ ^[0-9]+$ ]]; then
            DEVICE_TUNNEL_GATEWAY_PORT="\$RAW_DEVICE_TUNNEL_GATEWAY_PORT"
        fi
    fi

    python3 /usr/local/lib/estio/deploy-guard.py check "$DEPLOY_TOKEN" "$LIVE_REVISION"
    CRM_STAGED=0
    mark_rollout() {
        python3 "\$TARGET_DIR/scripts/web-slot.py" mark "$TARGET_COLOR" "$DEPLOY_TOKEN" "$RELEASE_REVISION" "\$1" "$VERIFIED_INCIDENT"
    }
    WEB_STAGED=0
    TRAFFIC_CHANGED=0
    RELEASE_COMMITTED=0
    ROLLBACK_CADDY="/etc/caddy/Caddyfile.rollback.$DEPLOY_TOKEN"
    cp /etc/caddy/Caddyfile "\$ROLLBACK_CADDY"
    rollback_on_error() {
        rc=\$?
        trap - EXIT TERM INT
        if [ "\$rc" -ne 0 ] && [ "\$TRAFFIC_CHANGED" -eq 1 ] && [ "\$RELEASE_COMMITTED" -eq 0 ]; then
            cp "\$ROLLBACK_CADDY" /etc/caddy/Caddyfile
            caddy validate --config /etc/caddy/Caddyfile
            systemctl reload caddy
            ln -sfn "\$ACTIVE_DIR" "\$SYMLINK_PATH"
            # Clients can open event streams during the soak. Only signal the
            # rejected candidate once Caddy routes new connections back.
            printf '%s\n' rollback > "\$TARGET_DIR/.next/estio-draining" || true
            bash "\$TARGET_DIR/scripts/studio-worker-restore.sh" "\$ACTIVE_DIR" "\$TARGET_DIR" "\$STUDIO_WORKER_APP_NAME" || true
            echo 'Interrupted release: previous traffic restored; manifest unchanged.'
        fi
        if [ "\$rc" -ne 0 ] && [ "\$RELEASE_COMMITTED" -eq 0 ]; then
            mark_rollout aborted || true
            if [ "\$CRM_STAGED" -eq 1 ]; then
                pm2 delete "estio-crm-\${TARGET_DIR##*-}" || true
            fi
            if [ "\$WEB_STAGED" -eq 1 ] && { [ "\$TRAFFIC_CHANGED" -eq 0 ] ||
                python3 "\$TARGET_DIR/scripts/web-slot.py" idle "\${TARGET_DIR##*-}"; }; then
                pm2 delete "\$TARGET_APP_NAME" || true
            fi
        fi
        exit "\$rc"
    }
    trap rollback_on_error EXIT
    trap 'exit 143' TERM INT

    echo "▶️  Starting target process \$TARGET_APP_NAME on :\$TARGET_PORT"
    if pm2 describe "\$TARGET_APP_NAME" > /dev/null 2>&1; then
        echo "Unexpected target process appeared after the guarded slot preparation." >&2
        exit 1
    fi

    cd "\$TARGET_DIR"
    if [ -f .env ]; then
        set -a
        . ./.env
        set +a
    fi
    # The candidate must not start before the reviewed copy receipt exists.
    NODE_ENV=production "\$TARGET_DIR/node_modules/.bin/tsx" -e 'import { assertStudioMergeReady } from "./lib/studio/merge-gate"; assertStudioMergeReady()'
    echo "🔐 Verifying secure settings storage..."
    if [ -n "\$VERIFY_SAVED_SETTINGS" ]; then
        npm run settings:kms-preflight -- --verify-saved
    else
        npm run settings:kms-preflight
    fi
    python3 scripts/web-slot.py memory 768
    mark_rollout start
    WEB_STAGED=1
    ESTIO_WEB_REVISION="$RELEASE_REVISION" PORT="\$TARGET_PORT" NODE_ENV=production PROCESS_ROLE=web pm2 start npm --name "\$TARGET_APP_NAME" -- start
    mark_rollout web

    echo "🩺 Waiting for target health check..."
    for i in \$(seq 1 45); do
        if curl -fsS "http://127.0.0.1:\$TARGET_PORT/api/health" > /dev/null 2>&1; then
            echo "✅ Target process healthy"
            break
        fi

        if [ "\$i" -eq 45 ]; then
            echo "❌ Target health check failed on :\$TARGET_PORT"
            pm2 logs "\$TARGET_APP_NAME" --lines 80 --nostream || true
            exit 1
        fi
        sleep 1
    done

    python3 scripts/web-slot.py memory 384
    CRM_STAGED=1
    ESTIO_WEB_REVISION="$RELEASE_REVISION" bash "\$TARGET_DIR/scripts/crm-deploy.sh" stage "\$TARGET_DIR" "\$ACTIVE_DIR"
    mark_rollout paused

    # Studio readiness must pass before the public symlink/Caddy traffic switch.
    # The helper checks dependencies before replacing a worker and requires this exact release/instance.
    bash "\$TARGET_DIR/scripts/studio-deploy-readiness.sh" "\$TARGET_DIR" "\$ACTIVE_DIR" "\$STUDIO_WORKER_APP_NAME"
    mark_rollout studio

    python3 /usr/local/lib/estio/deploy-guard.py check "$DEPLOY_TOKEN" "$LIVE_REVISION"
    TRAFFIC_CHANGED=1
    mark_rollout switch
    # Keep symlink aligned with active release directory for operational visibility.
    ln -sfn "\$TARGET_DIR" "\$SYMLINK_PATH"

    # Render the source-controlled Caddyfile for the target color, validate it,
    # then install it atomically. This prevents production-only routing drift.
    if [ -f "\$TARGET_DIR/Caddyfile" ]; then
        PREVIOUS_CADDY_PORT=\$(grep -Eo 'reverse_proxy[[:space:]]+localhost:(3001|3002)' /etc/caddy/Caddyfile | head -n1 | sed -E 's/.*:([0-9]+)/\\1/' || true)
        CADDY_CANDIDATE="/etc/caddy/Caddyfile.candidate.\$DEPLOY_TOKEN"
        cp "\$TARGET_DIR/Caddyfile" "\$CADDY_CANDIDATE"
        sed -E -i "s#localhost:(3001|3002)#localhost:\$TARGET_PORT#g" "\$CADDY_CANDIDATE"
        sed -E -i "s#127\\.0\\.0\\.1:8788#127.0.0.1:\$VIEWING_RELAY_PORT#g" "\$CADDY_CANDIDATE"
        sed -E -i "s#127\\.0\\.0\\.1:3220#127.0.0.1:\$DEVICE_TUNNEL_GATEWAY_PORT#g" "\$CADDY_CANDIDATE"

        caddy fmt --overwrite "\$CADDY_CANDIDATE"
        caddy validate --config "\$CADDY_CANDIDATE" --adapter caddyfile
        cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.\$(date +%Y%m%d%H%M%S)"
        mv "\$CADDY_CANDIDATE" /etc/caddy/Caddyfile
        systemctl reload caddy || systemctl restart caddy
        echo "🌐 Caddy now routes to localhost:\$TARGET_PORT"
    else
        echo "❌ Source-controlled Caddyfile not found in \$TARGET_DIR"
        exit 1
    fi

    echo "🩺 Running post-switch soak checks for \$SWITCH_SOAK_SECONDS seconds..."
    SOAK_ATTEMPTS="\$SWITCH_SOAK_SECONDS"
    if ! [[ "\$SOAK_ATTEMPTS" =~ ^[0-9]+$ ]] || [ "\$SOAK_ATTEMPTS" -lt 1 ]; then
        SOAK_ATTEMPTS=1
    fi

    SOAK_FAILED=0
    for i in \$(seq 1 "\$SOAK_ATTEMPTS"); do
        if ! curl -kfsS --resolve estio.co:443:127.0.0.1 "https://estio.co/api/health" > /dev/null 2>&1; then
            SOAK_FAILED=1
            break
        fi
        if ! curl -fsS "http://127.0.0.1:\$TARGET_PORT/api/health" > /dev/null 2>&1; then
            SOAK_FAILED=1
            break
        fi
        sleep 1
    done

    if [ "\$SOAK_FAILED" -eq 1 ]; then
        echo "❌ Post-switch soak failed. Rolling back traffic."
        if [ -n "\$ACTIVE_PORT" ] && [ -f /etc/caddy/Caddyfile ]; then
            sed -E -i "s#localhost:(3001|3002)#localhost:\$ACTIVE_PORT#g" /etc/caddy/Caddyfile
            sed -E -i "s#reverse_proxy[[:space:]]+localhost([[:space:]]|$)#reverse_proxy localhost:\$ACTIVE_PORT\\\\1#g" /etc/caddy/Caddyfile
            caddy validate --config /etc/caddy/Caddyfile
            systemctl reload caddy || systemctl restart caddy
        fi

        if [ -n "\$ACTIVE_DIR" ]; then
            ln -sfn "\$ACTIVE_DIR" "\$SYMLINK_PATH"
        fi

        if [ -n "\$ACTIVE_APP_NAME" ] && [ -n "\$ACTIVE_DIR" ] && [ -n "\$ACTIVE_PORT" ]; then
            if ! pm2 describe "\$ACTIVE_APP_NAME" > /dev/null 2>&1; then
                cd "\$ACTIVE_DIR"
                if [ -f .env ]; then
                    set -a
                    . ./.env
                    set +a
                fi
                PORT="\$ACTIVE_PORT" NODE_ENV=production PROCESS_ROLE=web pm2 start npm --name "\$ACTIVE_APP_NAME" -- start
            fi
        fi

        # The Studio worker was already replaced before the switch; roll it back with the web release.
        bash "\$TARGET_DIR/scripts/studio-worker-restore.sh" "\$ACTIVE_DIR" "\$TARGET_DIR" "\$STUDIO_WORKER_APP_NAME" || true

        echo "↩️  Rollback complete (previous upstream port: \${PREVIOUS_CADDY_PORT:-unknown}, restored to: \${ACTIVE_PORT:-none})"
        pm2 logs "\$TARGET_APP_NAME" --lines 120 --nostream || true
        exit 1
    fi
    echo "✅ Post-switch soak checks passed"
    if [ -f "\$ACTIVE_DIR/scripts/start-crm-worker.cjs" ]; then
        bash "\$TARGET_DIR/scripts/crm-deploy.sh" paused "\$ACTIVE_DIR"
    fi
    bash "\$TARGET_DIR/scripts/crm-deploy.sh" paused "\$TARGET_DIR"
    mark_rollout bothPaused
    python3 /usr/local/lib/estio/deploy-guard.py publish "$DEPLOY_TOKEN" "$RELEASE_REVISION" "$(cat .next/BUILD_ID)" "$BUILD_SOURCE_HASH" "$TARGET_COLOR"
    RELEASE_COMMITTED=1
    echo "RELEASE_TIMING stage=published epoch=\$(date +%s)"
    mark_rollout published
    # Retain this artifact's parent links across a rollback or slot replacement.
    # This optional report cannot publish a release or change the deployment ledger.
    if [ -f "\$TARGET_DIR/.next/dearbuild-parents.json" ]; then
        node "\$TARGET_DIR/scripts/dearbuild-release-graph.cjs" --archive "$DEPLOY_TOKEN" ||
            echo "DearBuild historical ancestry unavailable for this release"
    fi
    # App update checks must never advertise an unpublished candidate.
    printf '%s\n' "$RELEASE_REVISION" > "\$TARGET_DIR/.next/estio-published" || record_post_cutover_failure "App update marker unavailable"
    if [ -f /home/martin/.deploy-state/postgres-claims-held ]; then
        mv /home/martin/.deploy-state/postgres-claims-held /home/martin/.deploy-state/postgres-claims-released-"$DEPLOY_TOKEN"
    fi

    # Mark this deployment as current so stale delayed cleanup jobs become no-ops.
    printf "%s\n" "\$DEPLOY_TOKEN" > "\$CURRENT_DEPLOY_TOKEN_FILE"

    if [ -n "\$ACTIVE_APP_NAME" ] && [ "\$ACTIVE_APP_NAME" != "\$TARGET_APP_NAME" ]; then
        printf '%s\n' "$RELEASE_REVISION" > "\$ACTIVE_DIR/.next/estio-draining"
        nohup python3 "\$TARGET_DIR/scripts/web-slot.py" drain "\$ACTIVE_COLOR" "\$DEPLOY_TOKEN" "\$DRAIN_SECONDS" \
            </dev/null >/dev/null 2>&1 &
        if [ -f "\$ACTIVE_DIR/scripts/start-crm-worker.cjs" ]; then
            bash "\$TARGET_DIR/scripts/crm-deploy.sh" remove "\$ACTIVE_DIR" && mark_rollout removed || record_post_cutover_failure "Old CRM worker cleanup failed"
        fi
    fi
    if [ ! -f "\$TARGET_DIR/.next/legacy-crm" ]; then
        bash "\$TARGET_DIR/scripts/crm-deploy.sh" active "\$TARGET_DIR" && mark_rollout active || record_post_cutover_failure "CRM queues did not activate"
    else
        echo "CRM readiness passed. Embedded workers retain claims until the legacy web slot retires."
    fi

    # Report live availability separately from final acceptance. A slow edge
    # must not prevent service activation, PM2 save or retirement.
    python3 "\$TARGET_DIR/scripts/deploy-live-check.py" "$BUILD_ID" ||
        echo "Public verification pending. Check both domains before reporting live."

    if [ "\$DEPLOY_RUNTIME_SCOPE" != "web-viewing" ]; then
    echo "🧠 Ensuring dedicated scraping worker is running (\$SCRAPE_WORKER_APP_NAME)..."
    if pm2 describe "\$SCRAPE_WORKER_APP_NAME" > /dev/null 2>&1; then
        pm2 delete "\$SCRAPE_WORKER_APP_NAME" || true
    fi
    NODE_ENV=production PROCESS_ROLE=scrape-worker \
        pm2 start npm --name "\$SCRAPE_WORKER_APP_NAME" --cwd "\$SYMLINK_PATH" -- run start:scrape-worker
    mark_rollout scraper

    echo "🩺 Waiting for scrape worker readiness..."
    WORKER_READY=0
    for i in \$(seq 1 45); do
        if SCRAPE_WORKER_APP_NAME="\$SCRAPE_WORKER_APP_NAME" SCRAPE_WORKER_ENV_PATH="\$SYMLINK_PATH/.env" node <<-'NODE'
const { execSync } = require('child_process');
const fs = require('fs');

function parseEnvFile(path) {
    const values = {};
    if (!path || !fs.existsSync(path)) return values;
    const content = fs.readFileSync(path, 'utf8');
    for (const rawLine of content.split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const index = line.indexOf('=');
        if (index <= 0) continue;
        const key = line.slice(0, index).trim();
        let value = line.slice(index + 1).trim();
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }
        values[key] = value;
    }
    return values;
}

(async () => {
    const appName = process.env.SCRAPE_WORKER_APP_NAME || 'estio-scrape-worker';
    const envPath = process.env.SCRAPE_WORKER_ENV_PATH || '';

    let pm2List = [];
    try {
        pm2List = JSON.parse(execSync('pm2 jlist', { encoding: 'utf8' }));
    } catch {
        process.exit(2);
    }

    const worker = pm2List.find((entry) => entry && entry.name === appName);
    const workerPid = Number(worker?.pid || 0);
    const workerStatus = String(worker?.pm2_env?.status || worker?.status || '');
    if (workerStatus !== 'online' || !Number.isFinite(workerPid) || workerPid <= 0) {
        process.exit(3);
    }

    const envValues = parseEnvFile(envPath);
    const redisHost = envValues.REDIS_HOST || process.env.REDIS_HOST || '127.0.0.1';
    const redisPortRaw = envValues.REDIS_PORT || process.env.REDIS_PORT || '6379';
    const redisPort = Number(redisPortRaw);
    if (!Number.isFinite(redisPort) || redisPort <= 0) {
        process.exit(4);
    }

    const Redis = require('ioredis');
    const redis = new Redis({ host: redisHost, port: redisPort, lazyConnect: true });

    try {
        await redis.connect();
        const pattern = 'scraping-worker:heartbeat:instance:*';
        let cursor = '0';
        const keys = [];
        do {
            const [nextCursor, batch] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
            cursor = nextCursor;
            for (const key of batch) keys.push(key);
        } while (cursor !== '0');

        if (keys.length === 0) {
            process.exit(5);
        }

        const values = await redis.mget(...keys);
        const now = Date.now();
        let hasReadyHeartbeat = false;

        for (const value of values) {
            if (!value) continue;
            try {
                const payload = JSON.parse(value);
                const role = String(payload?.role || '');
                const updatedAtMs = new Date(payload?.updatedAt || '').getTime();
                const ageMs = now - updatedAtMs;
                if ((role === 'scrape-worker' || role === 'all') && Number.isFinite(ageMs) && ageMs <= 60_000) {
                    hasReadyHeartbeat = true;
                    break;
                }
            } catch {
                // Ignore malformed heartbeat payloads.
            }
        }

        if (!hasReadyHeartbeat) {
            process.exit(6);
        }

        process.exit(0);
    } catch {
        process.exit(7);
    } finally {
        try {
            await redis.quit();
        } catch {
            redis.disconnect();
        }
    }
})();
NODE
        then
            WORKER_READY=1
            echo "✅ Scrape worker is online and heartbeat-ready"
            break
        fi
        sleep 1
    done

    if [ "\$WORKER_READY" -ne 1 ]; then
        echo "❌ Scrape worker failed readiness checks (PM2 online + heartbeat)."
        pm2 describe "\$SCRAPE_WORKER_APP_NAME" || true
        pm2 logs "\$SCRAPE_WORKER_APP_NAME" --lines 120 --nostream || true
        exit 1
    fi

    fi

    echo "🔌 Ensuring viewing live relay process is running (\$VIEWING_RELAY_APP_NAME) on :\$VIEWING_RELAY_PORT..."
    if pm2 describe "\$VIEWING_RELAY_APP_NAME" > /dev/null 2>&1; then
        pm2 delete "\$VIEWING_RELAY_APP_NAME" || true
    fi
    NODE_ENV=production PROCESS_ROLE=viewing-live-relay \
        pm2 start npm --name "\$VIEWING_RELAY_APP_NAME" --cwd "\$SYMLINK_PATH" -- run start:viewing-live-relay
    mark_rollout relay

    echo "🩺 Waiting for viewing live relay readiness..."
    RELAY_READY=0
    for i in \$(seq 1 45); do
        if curl -fsS "http://127.0.0.1:\$VIEWING_RELAY_PORT/health" > /dev/null 2>&1; then
            RELAY_READY=1
            echo "✅ Viewing live relay is healthy"
            break
        fi
        sleep 1
    done

    if [ "\$RELAY_READY" -ne 1 ]; then
        echo "❌ Viewing live relay failed readiness checks on :\$VIEWING_RELAY_PORT."
        pm2 describe "\$VIEWING_RELAY_APP_NAME" || true
        pm2 logs "\$VIEWING_RELAY_APP_NAME" --lines 120 --nostream || true
        exit 1
    fi

    if [ "\$DEPLOY_RUNTIME_SCOPE" = "all" ]; then
    WHATSAPP_BRIDGE_SESSION_DIR="\${WHATSAPP_WEB_BRIDGE_SESSION_DIR:-$WHATSAPP_BRIDGE_SESSION_DIR_DEFAULT}"
    case "\$WHATSAPP_BRIDGE_SESSION_DIR" in
        /*) ;;
        *) echo "❌ WHATSAPP_WEB_BRIDGE_SESSION_DIR must be an absolute path"; exit 1 ;;
    esac
    if [ "\$WHATSAPP_BRIDGE_SESSION_DIR" = "/" ] || [ "\$WHATSAPP_BRIDGE_SESSION_DIR" = "/home" ] || [ "\$WHATSAPP_BRIDGE_SESSION_DIR" = "/home/martin" ]; then
        echo "❌ WHATSAPP_WEB_BRIDGE_SESSION_DIR is too broad for scoped Chromium cleanup"
        exit 1
    fi
    if echo "\$WHATSAPP_BRIDGE_SESSION_DIR" | grep -Eq '/estio-app(-blue|-green)?(/|$)'; then
        echo "❌ WHATSAPP_WEB_BRIDGE_SESSION_DIR must be outside release directories. Current: \$WHATSAPP_BRIDGE_SESSION_DIR"
        exit 1
    fi
    WHATSAPP_PROFILE_PATTERN="\$WHATSAPP_BRIDGE_SESSION_DIR/session-"
    fence_whatsapp_browser_for_gateway_restart() {
        if pm2 describe "\$WHATSAPP_BRIDGE_APP_NAME" > /dev/null 2>&1; then
            echo "🛑 Stopping the WhatsApp browser before replacing its gateway generation"
            pm2 delete "\$WHATSAPP_BRIDGE_APP_NAME" || true
        fi
        if pgrep -f "\$WHATSAPP_PROFILE_PATTERN" > /dev/null 2>&1; then
            echo "🧹 Terminating Chromium children scoped to the persistent WhatsApp session directory"
            pkill -TERM -f "\$WHATSAPP_PROFILE_PATTERN" 2>/dev/null || true
            for _ in \$(seq 1 30); do
                if ! pgrep -f "\$WHATSAPP_PROFILE_PATTERN" > /dev/null 2>&1; then break; fi
                sleep 1
            done
            if pgrep -f "\$WHATSAPP_PROFILE_PATTERN" > /dev/null 2>&1; then
                pkill -KILL -f "\$WHATSAPP_PROFILE_PATTERN" 2>/dev/null || true
            fi
        fi
    }

    # Distributed device egress with no active canary or production scope is a
    # clean "disabled" state: remove the gateway and bridge instead of letting
    # them crash-loop, and carry on. Canaries are never renewed automatically.
    DEVICE_EGRESS_STATE=\$(cd "\$SYMLINK_PATH" && ./node_modules/.bin/tsx scripts/ops/device-egress-activation.ts 2>/dev/null || true)
    printf '%s %s\n' "\$(date -u +%Y-%m-%dT%H:%M:%SZ)" "\${DEVICE_EGRESS_STATE:-invalid:unreadable}" > "\$DEPLOY_STATE_DIR/device-egress-status"
    RUN_WHATSAPP_BRIDGE=1
    if [ "\${DEVICE_EGRESS_STATE%%:*}" = "disabled" ]; then
        RUN_WHATSAPP_BRIDGE=0
        echo "⏸️  Android device egress is disabled (\${DEVICE_EGRESS_STATE#disabled:}): no active canary or production scope."
        echo "⏸️  Removing \$DEVICE_TUNNEL_GATEWAY_APP_NAME and \$WHATSAPP_BRIDGE_APP_NAME; renew or retire the canary deliberately to re-enable."
        fence_whatsapp_browser_for_gateway_restart
        if pm2 describe "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" > /dev/null 2>&1; then
            pm2 delete "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" || true
        fi
        rm -f "\$DEPLOY_STATE_DIR/device-tunnel-gateway.sha256"
    elif [ "\$DEVICE_EGRESS_STATE" != "enabled" ]; then
        RUN_WHATSAPP_BRIDGE=0
        record_post_cutover_failure "Android device egress configuration is invalid (\${DEVICE_EGRESS_STATE:-invalid:unreadable}); gateway and WhatsApp bridge left unchanged"
    elif [ -n "\${DEVICE_TUNNEL_JWT_SECRET:-}" ] && [ -n "\${DEVICE_TUNNEL_INTERNAL_SECRET:-}" ]; then
        echo "🔐 Ensuring Android device tunnel gateway is running (\$DEVICE_TUNNEL_GATEWAY_APP_NAME) on :\$DEVICE_TUNNEL_GATEWAY_PORT..."
        GATEWAY_HASH_FILE="\$DEPLOY_STATE_DIR/device-tunnel-gateway.sha256"
        EXPECTED_GATEWAY_CODE_HASH=\$(cd "\$SYMLINK_PATH" && sha256sum scripts/device-tunnel-gateway.ts lib/device-tunnel/*.ts lib/whatsapp/rate-limit*.ts package-lock.json 2>/dev/null | sha256sum | awk '{print \$1}' || true)
        EXPECTED_GATEWAY_CONFIG_HASH=\$(printf '%s\0' \
            "\$DEVICE_TUNNEL_GATEWAY_PORT" \
            "\${DEVICE_TUNNEL_GATEWAY_NODE_ID:-}" \
            "\${DEVICE_TUNNEL_GATEWAY_REGION:-}" \
            "\${DEVICE_TUNNEL_PUBLIC_URL:-}" \
            "\${DEVICE_TUNNEL_GATEWAY_INTERNAL_URL:-}" \
            "\${DEVICE_TUNNEL_TRUSTED_HOST_SUFFIXES:-}" \
            "\${DEVICE_TUNNEL_ALLOWED_HOST_SUFFIXES:-}" \
            "\${DEVICE_TUNNEL_DISTRIBUTED_PLACEMENT:-}" \
            "\${DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT:-}" \
            "\${DEVICE_TUNNEL_RUNTIME_LEASE_TTL_MS:-}" \
            "\${DEVICE_TUNNEL_RUNTIME_LEASE_RENEW_INTERVAL_MS:-}" \
            "\${DEVICE_TUNNEL_CANARY_SCOPES:-}" \
            "\${DEVICE_TUNNEL_PRODUCTION_SCOPES:-}" \
            "\${DEVICE_TUNNEL_FRESHNESS_MS:-}" \
            "\${DEVICE_TUNNEL_GATEWAY_CAPACITY_SESSIONS:-}" \
            "\${DEVICE_TUNNEL_JTI_CACHE_MAX_ENTRIES:-}" \
            "\${DEVICE_TUNNEL_MAX_FRAME_BYTES:-}" \
            "\${DEVICE_TUNNEL_MAX_STREAMS:-}" \
            "\${WHATSAPP_SESSION_AUTH_MODE:-}" \
            "\${WHATSAPP_RATE_LIMIT_MODE:-}" \
            "\${WHATSAPP_WEB_BRIDGE_URL:-}" \
            "\${WHATSAPP_WEB_BRIDGE_SECRET:-}" \
            "\$DEVICE_TUNNEL_JWT_SECRET" \
            "\$DEVICE_TUNNEL_INTERNAL_SECRET" | sha256sum | awk '{print \$1}')
        EXPECTED_GATEWAY_DEPLOY_HASH=\$(printf '%s:%s' "\$EXPECTED_GATEWAY_CODE_HASH" "\$EXPECTED_GATEWAY_CONFIG_HASH" | sha256sum | awk '{print \$1}')
        CURRENT_GATEWAY_DEPLOY_HASH=\$(sed -n '1p' "\$GATEWAY_HASH_FILE" 2>/dev/null || true)
        CURRENT_GATEWAY_RUNTIME_OWNER_INSTANCE_ID=\$(DEVICE_TUNNEL_GATEWAY_APP_NAME="\$DEVICE_TUNNEL_GATEWAY_APP_NAME" node -e 'const { execSync } = require("child_process"); const appName = process.env.DEVICE_TUNNEL_GATEWAY_APP_NAME; const list = JSON.parse(execSync("pm2 jlist", { encoding: "utf8" })); const app = list.find((entry) => entry && entry.name === appName); console.log(app?.pm2_env?.DEVICE_TUNNEL_RUNTIME_OWNER_INSTANCE_ID || app?.pm2_env?.env?.DEVICE_TUNNEL_RUNTIME_OWNER_INSTANCE_ID || "");' 2>/dev/null || true)
        ACTIVE_GATEWAY_RUNTIME_OWNER_INSTANCE_ID="\${DEVICE_TUNNEL_RUNTIME_OWNER_INSTANCE_ID:-}"
        GATEWAY_HEALTH_JSON=""
        if pm2 describe "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" > /dev/null 2>&1; then
            GATEWAY_HEALTH_JSON=\$(curl -fsS -H "x-device-tunnel-secret: \$DEVICE_TUNNEL_INTERNAL_SECRET" "http://127.0.0.1:\$DEVICE_TUNNEL_GATEWAY_PORT/health" 2>/dev/null || true)
        fi

        if [ -n "\$GATEWAY_HEALTH_JSON" ] \
            && [ -n "\$EXPECTED_GATEWAY_DEPLOY_HASH" ] \
            && [ "\$CURRENT_GATEWAY_DEPLOY_HASH" = "\$EXPECTED_GATEWAY_DEPLOY_HASH" ] \
            && { [ "\${DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT:-}" != "true" ] || [ -n "\$CURRENT_GATEWAY_RUNTIME_OWNER_INSTANCE_ID" ]; }; then
            ACTIVE_GATEWAY_RUNTIME_OWNER_INSTANCE_ID="\$CURRENT_GATEWAY_RUNTIME_OWNER_INSTANCE_ID"
            echo "✅ Android device tunnel gateway is healthy and unchanged; preserving connected relays"
        else
            fence_whatsapp_browser_for_gateway_restart
            if pm2 describe "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" > /dev/null 2>&1; then
                pm2 delete "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" || true
            fi
            NODE_ENV=production PROCESS_ROLE=device-tunnel-gateway DEVICE_TUNNEL_GATEWAY_PORT="\$DEVICE_TUNNEL_GATEWAY_PORT" \
                pm2 start npm --name "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" --stop-exit-codes 0 --cwd "\$SYMLINK_PATH" -- run start:device-tunnel-gateway || record_post_cutover_failure "Android device tunnel gateway failed to start"
            TUNNEL_GATEWAY_READY=0
            for i in \$(seq 1 45); do
                if curl -fsS -H "x-device-tunnel-secret: \$DEVICE_TUNNEL_INTERNAL_SECRET" "http://127.0.0.1:\$DEVICE_TUNNEL_GATEWAY_PORT/health" > /dev/null 2>&1; then
                    TUNNEL_GATEWAY_READY=1
                    printf '%s\n' "\$EXPECTED_GATEWAY_DEPLOY_HASH" > "\$GATEWAY_HASH_FILE"
                    echo "✅ Android device tunnel gateway is healthy"
                    break
                fi
                sleep 1
            done
            if [ "\$TUNNEL_GATEWAY_READY" -ne 1 ]; then
                pm2 logs "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" --lines 120 --nostream || true
                RUN_WHATSAPP_BRIDGE=0
                record_post_cutover_failure "Android device tunnel gateway failed readiness checks; WhatsApp bridge step skipped"
            fi
        fi
    else
        fence_whatsapp_browser_for_gateway_restart
        if pm2 describe "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" > /dev/null 2>&1; then
            pm2 delete "\$DEVICE_TUNNEL_GATEWAY_APP_NAME" || true
        fi
        rm -f "\$DEPLOY_STATE_DIR/device-tunnel-gateway.sha256"
        echo "⚠️  Android device tunnel gateway is disabled; configure DEVICE_TUNNEL_JWT_SECRET and DEVICE_TUNNEL_INTERNAL_SECRET to enable it."
    fi

    if [ "\$RUN_WHATSAPP_BRIDGE" -eq 1 ]; then
    echo "📱 Ensuring WhatsApp Web Bridge process is running (\$WHATSAPP_BRIDGE_APP_NAME) on :\$WHATSAPP_BRIDGE_PORT..."
    mkdir -p "\$WHATSAPP_BRIDGE_SESSION_DIR"
    stop_orphaned_whatsapp_bridge_browsers() {
        local session_pattern="\$WHATSAPP_BRIDGE_SESSION_DIR/session-"
        if ! pgrep -f "\$session_pattern" > /dev/null 2>&1; then
            return
        fi
        echo "🧹 Stopping orphaned WhatsApp Chromium processes before browser rebinding"
        pkill -TERM -f "\$session_pattern" 2>/dev/null || true
        for _ in \$(seq 1 10); do
            if ! pgrep -f "\$session_pattern" > /dev/null 2>&1; then
                return
            fi
            sleep 1
        done
        pkill -KILL -f "\$session_pattern" 2>/dev/null || true
    }

    WHATSAPP_BRIDGE_APP_WEBHOOK_URL=""
    if [ -f "\$SYMLINK_PATH/.env" ]; then
        WHATSAPP_BRIDGE_APP_WEBHOOK_URL=\$(grep -E '^WHATSAPP_WEB_BRIDGE_APP_WEBHOOK_URL=' "\$SYMLINK_PATH/.env" | tail -n1 | sed -E 's/^[^=]+=//' | tr -d '"' | tr -d "'" || true)
    fi
    if [ -z "\$WHATSAPP_BRIDGE_APP_WEBHOOK_URL" ]; then
        WHATSAPP_BRIDGE_APP_WEBHOOK_URL="https://estio.co/api/webhooks/whatsapp-web-bridge"
    fi

    BRIDGE_SECRET=""
    if [ -f "\$SYMLINK_PATH/.env" ]; then
        BRIDGE_SECRET=\$(grep -E '^WHATSAPP_WEB_BRIDGE_SECRET=' "\$SYMLINK_PATH/.env" | tail -n1 | sed -E 's/^[^=]+=//' | tr -d '"' | tr -d "'" || true)
    fi

    probe_whatsapp_bridge_health() {
        if [ -n "\$BRIDGE_SECRET" ]; then
            curl --connect-timeout "$WHATSAPP_BRIDGE_CONNECT_TIMEOUT_SECONDS" --max-time "$WHATSAPP_BRIDGE_HEALTH_TIMEOUT_SECONDS" -fsS -H "x-whatsapp-web-bridge-secret: \$BRIDGE_SECRET" "http://127.0.0.1:\$WHATSAPP_BRIDGE_PORT/health" 2>/dev/null || true
        else
            curl --connect-timeout "$WHATSAPP_BRIDGE_CONNECT_TIMEOUT_SECONDS" --max-time "$WHATSAPP_BRIDGE_HEALTH_TIMEOUT_SECONDS" -fsS "http://127.0.0.1:\$WHATSAPP_BRIDGE_PORT/health" 2>/dev/null || true
        fi
    }

    whatsapp_bridge_has_ready_session() {
        BRIDGE_HEALTH_JSON="\$1" node <<-'NODE'
const health = JSON.parse(process.env.BRIDGE_HEALTH_JSON || '{}');
const sessions = Array.isArray(health.sessions) ? health.sessions : [];
process.exit(sessions.some((session) => session && session.ready) ? 0 : 1);
NODE
    }

    write_whatsapp_bridge_deploy_status() {
        BRIDGE_HEALTH_JSON="\$1" BRIDGE_DEPLOY_STATUS="\$2" BRIDGE_STATE_FILE="\$DEPLOY_STATE_DIR/whatsapp-web-bridge-readiness.json" node <<-'NODE' || true
const fs = require('fs');
const health = JSON.parse(process.env.BRIDGE_HEALTH_JSON || '{}');
const sessions = Array.isArray(health.sessions) ? health.sessions : [];
const readySessions = sessions.filter((session) => session && session.ready);
const payload = {
    status: process.env.BRIDGE_DEPLOY_STATUS || 'unknown',
    checkedAt: new Date().toISOString(),
    ok: Boolean(health.ok),
    sessionCount: sessions.length,
    readySessionCount: readySessions.length,
    sessionDir: health.sessionDir || null,
    sessions: sessions.map((session) => ({
        sessionId: session.sessionId || null,
        locationId: session.locationId || null,
        status: session.status || null,
        ready: Boolean(session.ready),
        lastEventAt: session.lastEventAt || null,
        lastReadyAt: session.lastReadyAt || null,
        lastErrorCode: session.lastErrorCode || null,
        lastWebhookSuccessAt: session.lastWebhookSuccessAt || null,
        lastWebhookErrorAt: session.lastWebhookErrorAt || null,
    })),
};
fs.writeFileSync(process.env.BRIDGE_STATE_FILE, JSON.stringify(payload, null, 2) + '\n');
NODE
    }

    echo "🧹 Enforcing WhatsApp Web Bridge PM2 singleton..."
    WHATSAPP_BRIDGE_SINGLETON_JSON=\$(WHATSAPP_BRIDGE_APP_NAME="\$WHATSAPP_BRIDGE_APP_NAME" EXPECTED_CWD="\$SYMLINK_PATH" EXPECTED_WEBHOOK_URL="\$WHATSAPP_BRIDGE_APP_WEBHOOK_URL" EXPECTED_SESSION_DIR="\$WHATSAPP_BRIDGE_SESSION_DIR" APPLY=1 node "\$SYMLINK_PATH/scripts/ops/whatsapp-bridge-pm2-singleton.js" 2>/dev/null || true)
    if [ -n "\$WHATSAPP_BRIDGE_SINGLETON_JSON" ]; then
        WHATSAPP_BRIDGE_SINGLETON_JSON="\$WHATSAPP_BRIDGE_SINGLETON_JSON" node <<-'NODE' || true
const result = JSON.parse(process.env.WHATSAPP_BRIDGE_SINGLETON_JSON || '{}');
const duplicateCount = Array.isArray(result.duplicates) ? result.duplicates.length : 0;
if (duplicateCount > 0) {
    console.log('🧹 Removed duplicate WhatsApp Web Bridge PM2 entries: ' + duplicateCount);
}
if (result.keep) {
    console.log('📱 Keeping WhatsApp Web Bridge PM2 id=' + result.keep.id + ' status=' + result.keep.status + ' restarts=' + result.keep.restarts);
}
NODE
    fi

    CURRENT_BRIDGE_WEBHOOK_URL=\$(WHATSAPP_BRIDGE_APP_NAME="\$WHATSAPP_BRIDGE_APP_NAME" node -e 'const { execSync } = require("child_process"); const appName = process.env.WHATSAPP_BRIDGE_APP_NAME; const list = JSON.parse(execSync("pm2 jlist", { encoding: "utf8" })); const app = list.find((entry) => entry && entry.name === appName); console.log(app?.pm2_env?.WHATSAPP_WEB_BRIDGE_APP_WEBHOOK_URL || app?.pm2_env?.env?.WHATSAPP_WEB_BRIDGE_APP_WEBHOOK_URL || "");' 2>/dev/null || true)
    CURRENT_BRIDGE_SESSION_DIR=\$(WHATSAPP_BRIDGE_APP_NAME="\$WHATSAPP_BRIDGE_APP_NAME" node -e 'const { execSync } = require("child_process"); const appName = process.env.WHATSAPP_BRIDGE_APP_NAME; const list = JSON.parse(execSync("pm2 jlist", { encoding: "utf8" })); const app = list.find((entry) => entry && entry.name === appName); console.log(app?.pm2_env?.WHATSAPP_WEB_BRIDGE_SESSION_DIR || app?.pm2_env?.env?.WHATSAPP_WEB_BRIDGE_SESSION_DIR || "");' 2>/dev/null || true)
    CURRENT_BRIDGE_CWD=\$(WHATSAPP_BRIDGE_APP_NAME="\$WHATSAPP_BRIDGE_APP_NAME" node -e 'const { execSync } = require("child_process"); const appName = process.env.WHATSAPP_BRIDGE_APP_NAME; const list = JSON.parse(execSync("pm2 jlist", { encoding: "utf8" })); const app = list.find((entry) => entry && entry.name === appName); console.log(app?.pm2_env?.pm_cwd || "");' 2>/dev/null || true)
    CURRENT_BRIDGE_CODE_HASH=\$(WHATSAPP_BRIDGE_APP_NAME="\$WHATSAPP_BRIDGE_APP_NAME" node -e 'const { execSync } = require("child_process"); const appName = process.env.WHATSAPP_BRIDGE_APP_NAME; const list = JSON.parse(execSync("pm2 jlist", { encoding: "utf8" })); const app = list.find((entry) => entry && entry.name === appName); console.log(app?.pm2_env?.WHATSAPP_WEB_BRIDGE_CODE_HASH || app?.pm2_env?.env?.WHATSAPP_WEB_BRIDGE_CODE_HASH || "");' 2>/dev/null || true)
    EXPECTED_BRIDGE_CODE_HASH=\$(cd "\$SYMLINK_PATH" && sha256sum scripts/whatsapp-web-bridge-service.ts lib/whatsapp/web-bridge-*.ts lib/whatsapp/session-auth-*.ts lib/device-tunnel/runtime-ownership.ts lib/device-tunnel/canary-control.ts lib/device-tunnel/multi-node-operations.ts 2>/dev/null | sha256sum | awk '{print \$1}' || true)
    BRIDGE_HEALTH_JSON=\$(probe_whatsapp_bridge_health)

    if [ -n "\$BRIDGE_HEALTH_JSON" ] && whatsapp_bridge_has_ready_session "\$BRIDGE_HEALTH_JSON" && [ "\$CURRENT_BRIDGE_WEBHOOK_URL" = "\$WHATSAPP_BRIDGE_APP_WEBHOOK_URL" ] && [ "\$CURRENT_BRIDGE_SESSION_DIR" = "\$WHATSAPP_BRIDGE_SESSION_DIR" ] && [ "\$CURRENT_BRIDGE_CWD" = "\$SYMLINK_PATH" ] && [ -n "\$EXPECTED_BRIDGE_CODE_HASH" ] && [ "\$CURRENT_BRIDGE_CODE_HASH" = "\$EXPECTED_BRIDGE_CODE_HASH" ]; then
        echo "✅ WhatsApp Web Bridge service is already reachable; preserving existing browser session"
    else
        if [ -n "\$BRIDGE_HEALTH_JSON" ] && [ -n "\$CURRENT_BRIDGE_WEBHOOK_URL" ] && [ "\$CURRENT_BRIDGE_WEBHOOK_URL" != "\$WHATSAPP_BRIDGE_APP_WEBHOOK_URL" ]; then
            echo "🔁 WhatsApp Web Bridge webhook changed; restarting once to move from \$CURRENT_BRIDGE_WEBHOOK_URL to \$WHATSAPP_BRIDGE_APP_WEBHOOK_URL"
        fi
        if [ -n "\$CURRENT_BRIDGE_SESSION_DIR" ] && [ "\$CURRENT_BRIDGE_SESSION_DIR" != "\$WHATSAPP_BRIDGE_SESSION_DIR" ]; then
            echo "🔁 WhatsApp Web Bridge session dir changed; restarting with persistent dir \$WHATSAPP_BRIDGE_SESSION_DIR"
        fi
        if [ -n "\$CURRENT_BRIDGE_CWD" ] && [ "\$CURRENT_BRIDGE_CWD" != "\$SYMLINK_PATH" ]; then
            echo "🔁 WhatsApp Web Bridge cwd changed; restarting from \$SYMLINK_PATH"
        fi
        if [ -n "\$EXPECTED_BRIDGE_CODE_HASH" ] && [ "\$CURRENT_BRIDGE_CODE_HASH" != "\$EXPECTED_BRIDGE_CODE_HASH" ]; then
            echo "🔁 WhatsApp Web Bridge code changed; restarting worker while preserving session dir \$WHATSAPP_BRIDGE_SESSION_DIR"
        fi
        if pm2 describe "\$WHATSAPP_BRIDGE_APP_NAME" > /dev/null 2>&1; then
            pm2 delete "\$WHATSAPP_BRIDGE_APP_NAME" || true
        fi
        stop_orphaned_whatsapp_bridge_browsers
        NODE_ENV=production PROCESS_ROLE=whatsapp-bridge DEVICE_TUNNEL_RUNTIME_OWNER_INSTANCE_ID="\$ACTIVE_GATEWAY_RUNTIME_OWNER_INSTANCE_ID" WHATSAPP_WEB_BRIDGE_SESSION_DIR="\$WHATSAPP_BRIDGE_SESSION_DIR" WHATSAPP_WEB_BRIDGE_APP_WEBHOOK_URL="\$WHATSAPP_BRIDGE_APP_WEBHOOK_URL" WHATSAPP_WEB_BRIDGE_CODE_HASH="\$EXPECTED_BRIDGE_CODE_HASH" \
            pm2 start npm --name "\$WHATSAPP_BRIDGE_APP_NAME" --kill-timeout 200000 --stop-exit-codes 0 --cwd "\$SYMLINK_PATH" -- run start:whatsapp-web-bridge || record_post_cutover_failure "WhatsApp Web Bridge failed to start"
    fi
    echo "📱 WhatsApp Web Bridge app webhook: \$WHATSAPP_BRIDGE_APP_WEBHOOK_URL"

    echo "🩺 Waiting for WhatsApp Web Bridge readiness..."
    BRIDGE_READY=0
    for i in \$(seq 1 45); do
        BRIDGE_HEALTH_JSON=\$(probe_whatsapp_bridge_health)
        if [ -n "\$BRIDGE_HEALTH_JSON" ]; then
            BRIDGE_READY=1
            echo "✅ WhatsApp Web Bridge service is reachable"
            break
        fi
        sleep 1
    done

    if [ "\$BRIDGE_READY" -ne 1 ]; then
        echo "⚠️  WhatsApp Web Bridge failed bounded health checks on :\$WHATSAPP_BRIDGE_PORT."
        pm2 describe "\$WHATSAPP_BRIDGE_APP_NAME" || true
        pm2 logs "\$WHATSAPP_BRIDGE_APP_NAME" --lines 120 --nostream || true
        write_whatsapp_bridge_deploy_status "\${BRIDGE_HEALTH_JSON:-{}}" "unreachable"
        if [ "\$REQUIRE_WHATSAPP_BRIDGE_READY" = "true" ]; then
            record_post_cutover_failure "WhatsApp Web Bridge is unreachable and REQUIRE_WHATSAPP_BRIDGE_READY=true"
        else
            echo "⚠️  Continuing deploy because app cutover is healthy and bridge readiness is non-blocking."
        fi
    fi

    BRIDGE_SESSION_READY=0
    if [ -n "\$BRIDGE_HEALTH_JSON" ]; then
        LAST_BRIDGE_HEALTH_JSON="\$BRIDGE_HEALTH_JSON"
        if ! [[ "\$WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS" =~ ^[0-9]+$ ]] || [ "\$WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS" -lt 0 ]; then
            WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS=300
        fi
        if ! [[ "\$WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS" =~ ^[0-9]+$ ]] || [ "\$WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS" -lt 1 ]; then
            WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS=5
        fi

        echo "🩺 Waiting up to \$WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS seconds for a ready WhatsApp Web session..."
        ELAPSED_SECONDS=0
        while [ "\$ELAPSED_SECONDS" -le "\$WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS" ]; do
            BRIDGE_HEALTH_JSON=\$(probe_whatsapp_bridge_health)
            if [ -n "\$BRIDGE_HEALTH_JSON" ]; then
                LAST_BRIDGE_HEALTH_JSON="\$BRIDGE_HEALTH_JSON"
            fi
            if [ -n "\$BRIDGE_HEALTH_JSON" ] && whatsapp_bridge_has_ready_session "\$BRIDGE_HEALTH_JSON"; then
                BRIDGE_SESSION_READY=1
                echo "✅ WhatsApp Web Bridge has at least one ready session"
                break
            fi
            if [ "\$ELAPSED_SECONDS" -ge "\$WHATSAPP_BRIDGE_SESSION_READY_WAIT_SECONDS" ]; then
                break
            fi
            sleep "\$WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS"
            ELAPSED_SECONDS=\$((ELAPSED_SECONDS + WHATSAPP_BRIDGE_SESSION_READY_POLL_SECONDS))
        done

        BRIDGE_HEALTH_JSON="\$LAST_BRIDGE_HEALTH_JSON"

        if [ "\$BRIDGE_SESSION_READY" -eq 1 ]; then
            write_whatsapp_bridge_deploy_status "\$BRIDGE_HEALTH_JSON" "ready"
        else
            write_whatsapp_bridge_deploy_status "\$BRIDGE_HEALTH_JSON" "degraded_no_ready_session"
            echo "⚠️  WhatsApp Web Bridge service is reachable, but no WhatsApp session became ready during the deploy grace period."
            echo "⚠️  Deploy status for this subsystem: degraded_no_ready_session. Details saved to \$DEPLOY_STATE_DIR/whatsapp-web-bridge-readiness.json"
            if [ "\$REQUIRE_WHATSAPP_BRIDGE_READY" = "true" ]; then
                record_post_cutover_failure "No WhatsApp session became ready and REQUIRE_WHATSAPP_BRIDGE_READY=true"
            else
                echo "⚠️  Continuing deploy because app cutover is healthy and WhatsApp session readiness is non-blocking."
            fi
        fi
    fi

    if [ -n "\$BRIDGE_HEALTH_JSON" ]; then
        BRIDGE_HEALTH_JSON="\$BRIDGE_HEALTH_JSON" node <<-'NODE'
const health = JSON.parse(process.env.BRIDGE_HEALTH_JSON || '{}');
const sessions = Array.isArray(health.sessions) ? health.sessions : [];
const readySessions = sessions.filter((session) => session && session.ready);
console.log('📱 WhatsApp Web Bridge health: ok=' + Boolean(health.ok) + ' sessions=' + sessions.length + ' ready=' + readySessions.length);

for (const session of sessions) {
    const status = String(session.status || 'unknown');
    const ready = Boolean(session.ready);
    const phone = session.phone ? '***' + String(session.phone).slice(-4) : 'not available';
    const locationId = session.locationId || 'unknown location';
    const lastWebhookSuccessMs = Date.parse(String(session.lastWebhookSuccessAt || ''));
    const lastWebhookErrorMs = Date.parse(String(session.lastWebhookErrorAt || ''));
    const hasWebhookSuccessAt = Number.isFinite(lastWebhookSuccessMs);
    const hasWebhookErrorAt = Number.isFinite(lastWebhookErrorMs);
    const webhookFailure = Boolean(session.lastError && (hasWebhookErrorAt || /^App webhook failed\b/i.test(String(session.lastError || ''))));
    const activeLastError = Boolean(webhookFailure && (!hasWebhookSuccessAt || !hasWebhookErrorAt || lastWebhookErrorMs >= lastWebhookSuccessMs));
    const webhookState = webhookFailure
        ? ' appWebhookLastError=' + (activeLastError ? 'active' : 'historical') + ':' + session.lastError
        : session.lastError
            ? ' workerLastError=' + session.lastError
        : '';
    const webhookTiming = session.lastWebhookSuccessAt
        ? ' appWebhookLastSuccessAt=' + session.lastWebhookSuccessAt
        : '';
    console.log('   - ' + locationId + ': status=' + status + ' ready=' + ready + ' phone=' + phone + webhookState + webhookTiming);
}

const needsQr = sessions.some((session) => String(session?.status || '') === 'qr');
if (needsQr) {
    console.log('⚠️  A WhatsApp session explicitly entered QR state. Relink only after confirming the durable restore cannot recover.');
} else if (readySessions.length === 0) {
    console.log('⏳ WhatsApp recovery is continuing automatically. Do not restart Android or scan a QR while status is starting/authenticated.');
}
NODE
    fi
    fi

    for RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAME in \$RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAMES; do
        echo "📞 Retiring WhatsApp call R&D process if present (\$RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAME)..."
        if pm2 describe "\$RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAME" > /dev/null 2>&1; then
            pm2 delete "\$RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAME" || true
            echo "✅ Retired WhatsApp call R&D PM2 process removed: \$RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAME"
        else
            echo "✅ No retired WhatsApp call R&D PM2 process is running: \$RETIRED_WHATSAPP_CALL_BRIDGE_APP_NAME"
        fi
    done

    fi

    # Remove legacy single-process deployment if present.
    if pm2 describe estio-app > /dev/null 2>&1; then
        pm2 delete estio-app || true
    fi

    # Studio schedules are part of the release: the guarded deploy installs/refreshes only the Studio bin purge and Studio schedules crontab entries (idempotent, other
    # entries untouched). DEPLOY_CRON_RUN_ONCE=studio-bin-purge|studio-schedules also runs that job once and prints its log, as the hand-run check.
    echo "📅 Ensuring the Studio bin purge cron entry..."
    bash "\$SYMLINK_PATH/scripts/install-cron.sh" --postgres-backup-only || record_post_cutover_failure "PostgreSQL backup cron failed"
    bash "\$SYMLINK_PATH/scripts/install-cron.sh" --studio-bin-purge-only || record_post_cutover_failure "Studio bin purge cron entry could not be installed"
    echo "📅 Ensuring the Studio schedules cron entry (delivers deferred Knowledge notices)..."
    bash "\$SYMLINK_PATH/scripts/install-cron.sh" --studio-schedules-only || record_post_cutover_failure "Studio schedules cron entry could not be installed"
    if [ -n "\$CRON_RUN_ONCE" ]; then
        echo "▶️  Running \$CRON_RUN_ONCE once"
        if ! bash "\$SYMLINK_PATH/scripts/run-cron-endpoint.sh" "\$CRON_RUN_ONCE" 280; then
            if [ -n "\$CRON_RUN_REQUIRED" ]; then record_post_cutover_failure "\$CRON_RUN_ONCE manual run failed"; else echo "⚠️  \$CRON_RUN_ONCE release run failed; the next schedule sweep will retry."; fi
        fi
        tail -n 6 "\$SYMLINK_PATH/logs/\$CRON_RUN_ONCE-cron.log" || true
    fi

    pm2 save
    mark_rollout saved
    pm2 list

    if [ -n "\$POST_CUTOVER_FAILURES" ]; then
        echo "❌ Traffic is switched, the old slot drain is scheduled and PM2 state is saved, but these steps failed:\${POST_CUTOVER_FAILURES#; }"
        exit 1
    fi
ENDSSH

release_time services_complete
echo "✅ Published. Release acceptance requires retirement and two healthy five-minute samples."
