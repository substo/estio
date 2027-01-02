#!/usr/bin/env bash
# Exercise installation in a disposable folder, without building or opening the app.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
BIN="$SCRATCH/bin with spaces"
# The skill goes under HOME; keep it out of the real one.
export HOME="$SCRATCH/home dir"
unset SUBSTO_APP_DIR SUBSTO_SKILL_DIRS
fail() { echo "FAIL: $*" >&2; exit 1; }

# Never build, stop or open a real app, even if a guard regresses.
FAKE_BIN="$SCRATCH/fake-bin"
mkdir -p "$FAKE_BIN"
export PATH="$FAKE_BIN:$PATH"
for command in swift pkill codesign; do
  cat > "$FAKE_BIN/$command" <<'BLOCK'
#!/usr/bin/env bash
if [[ "${0##*/}" == swift && "${EXPECT_STAGING:-}" == 1 ]]; then
  touch "$HOME/staging-requested"
else
  touch "$HOME/unexpected-command"
fi
exit 1
BLOCK
done
cat > "$FAKE_BIN/osascript" <<'RUNNING'
#!/usr/bin/env bash
printf '%s\n' "${RUNNING_APPS:-}"
exit "${QUERY_STATUS:-0}"
RUNNING
cat > "$FAKE_BIN/open" <<'OPEN'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$HOME/open-args"
if [[ "${OPEN_FAIL:-}" == 1 ]]; then
  echo "cannot open $*" >&2
  exit 1
fi
OPEN
chmod +x "$FAKE_BIN/"*

bash "$SCRIPT_DIR/install.sh" "$BIN"
[[ -L "$BIN/substo" && "$(readlink "$BIN/substo")" == "$SCRIPT_DIR/substo" ]]
bash "$SCRIPT_DIR/install.sh" "$BIN"

# The agent skill is linked where Claude Code and Codex look.
for dir in "$HOME/.claude/skills" "$HOME/.agents/skills"; do
  [[ -L "$dir/substo-video" && "$(readlink "$dir/substo-video")" == "$SCRIPT_DIR/skills/substo-video" ]]
done
[[ -f "$HOME/.claude/skills/substo-video/SKILL.md" ]]
# Someone's own skill called substo is left alone, and that's not an error.
rm "$HOME/.agents/skills/substo-video"
mkdir "$HOME/.agents/skills/substo-video"
bash "$SCRIPT_DIR/install.sh" "$BIN" 2>/dev/null
[[ -d "$HOME/.agents/skills/substo-video" && ! -L "$HOME/.agents/skills/substo-video" ]]
# SUBSTO_SKILL_DIRS chooses the folders, or skips the skill when empty.
SUBSTO_SKILL_DIRS="$SCRATCH/elsewhere" bash "$SCRIPT_DIR/install.sh" "$BIN" >/dev/null
[[ -L "$SCRATCH/elsewhere/substo-video" ]] || fail "custom skill directory"
rm "$HOME/.claude/skills/substo-video"
SUBSTO_SKILL_DIRS="" bash "$SCRIPT_DIR/install.sh" "$BIN" >/dev/null
[[ ! -e "$HOME/.claude/skills/substo-video" ]]

# Moving from an older clone should replace its dangling symlink.
ln -sfn "$SCRATCH/old-clone/substo" "$BIN/substo"
bash "$SCRIPT_DIR/install.sh" "$BIN"
[[ "$(readlink "$BIN/substo")" == "$SCRIPT_DIR/substo" ]]

# Invoke the installed link with a fake app bundle to check path resolution
# and argument forwarding, without triggering setup or touching the real app.
APP="$SCRATCH/app with spaces/Substo Video.app"
mkdir -p "$APP/Contents/MacOS"
cp "$SCRIPT_DIR/Resources/Info.plist" "$APP/Contents/Info.plist"
touch "$APP/Contents/MacOS/substo-app"
chmod +x "$APP/Contents/MacOS/substo-app"
cat > "$APP/Contents/MacOS/substo" <<'CLI'
#!/usr/bin/env bash
printf '%s\n' "$@"
CLI
chmod +x "$APP/Contents/MacOS/substo"
[[ "$(SUBSTO_APP_DIR="$APP" "$BIN/substo" 'two words' --json)" == $'two words\n--json' ]] || fail "CLI arguments"

export SUBSTO_APP_DIR="$APP"
if "$BIN/substo" url command 2>/dev/null; then
  fail "substo url sent a link without a key"
fi
KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
mkdir -p "$HOME/Library/Application Support/Substo"
printf '%s' "$KEY" > "$HOME/Library/Application Support/Substo/url-key"

# A running copy with the same ID can receive even an explicitly targeted open.
# Fail before sending a document or a signed URL, rebuilding, or stopping anything.
refuses() {
  local error
  rm -f "$HOME/open-args"
  if error="$("$BIN/substo" "$@" 2>&1)" || [[ -z "$error" || "$error" == *"$KEY"* ||
      -e "$HOME/open-args" || -e "$HOME/unexpected-command" ]]; then
    fail "unsafe or unexplained result for $1"
  fi
}
LEGACY="$HOME/Applications/Studio.app"
mkdir -p "$HOME/Applications"
cp -R "$APP" "$LEGACY"
RUNNING_APPS="$LEGACY" refuses url command
RUNNING_APPS="$LEGACY" refuses app "My project.substo"
RUNNING_APPS="$APP"$'\n'"$LEGACY" refuses app
RUNNING_APPS="$LEGACY" refuses restart-app
RUNNING_APPS="$APP" refuses restart-app
QUERY_STATUS=1 refuses url command

# Same ID alone does not make Studio a valid replacement or launch target.
SUBSTO_APP_DIR="$LEGACY" refuses setup
SUBSTO_APP_DIR="$LEGACY" refuses app
SUBSTO_APP_DIR="$LEGACY" refuses url command
( cd "$HOME/Applications" && SUBSTO_APP_DIR="Studio.app" refuses setup )
RUNNING_APPS="$APP" refuses setup
# An explicit, separate build can stage files without opening an editor.
STAGED="$SCRATCH/staged/Substo Video.app"
RUNNING_APPS="$APP" SUBSTO_APP_DIR="$STAGED" refuses app
RUNNING_APPS="$APP" SUBSTO_APP_DIR="$STAGED" refuses restart-app
if EXPECT_STAGING=1 RUNNING_APPS="$APP" SUBSTO_APP_DIR="$STAGED" "$BIN/substo" setup >/dev/null 2>&1; then
  fail "fake compiler unexpectedly succeeded"
fi
[[ -e "$HOME/staging-requested" && ! -e "$HOME/open-args" ]] || fail "isolated staging blocked"
WRONG="$SCRATCH/foreign/Substo Video.app"
mkdir -p "$(dirname "$WRONG")"
cp -R "$APP" "$WRONG"
plutil -replace CFBundleName -string Studio "$WRONG/Contents/Info.plist"
SUBSTO_APP_DIR="$WRONG" refuses setup
SUBSTO_APP_DIR="$WRONG" refuses url command
plutil -replace CFBundleName -string "Substo Video" "$WRONG/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string com.example.foreign "$WRONG/Contents/Info.plist"
SUBSTO_APP_DIR="$WRONG" refuses setup
SUBSTO_APP_DIR="$WRONG" refuses app
SUBSTO_APP_DIR="$WRONG" refuses url command
SUBSTO_APP_DIR="$WRONG" refuses help
ln -s "$LEGACY" "$SCRATCH/Alias.app"
SUBSTO_APP_DIR="$SCRATCH/Alias.app" refuses setup
SUBSTO_APP_DIR="$SCRATCH/Alias.app" refuses url command

# An idle legacy copy does not change the default. Reuse the selected process.
DEFAULT="$HOME/Applications/Substo Video.app"
cp -R "$APP" "$DEFAULT"
# A build can update the idle default while Studio is open, but must never
# activate the other copy or overwrite a target with open windows.
rm -f "$HOME/staging-requested"
if EXPECT_STAGING=1 RUNNING_APPS="$LEGACY" SUBSTO_APP_DIR="" "$BIN/substo" setup >/dev/null 2>&1; then
  fail "fake compiler unexpectedly succeeded"
fi
[[ -e "$HOME/staging-requested" && ! -e "$HOME/open-args" ]] || fail "idle default staging blocked"
RUNNING_APPS="$DEFAULT" SUBSTO_APP_DIR="" refuses setup
RUNNING_APPS="$LEGACY" SUBSTO_APP_DIR="" refuses app
SUBSTO_APP_DIR="" "$BIN/substo" app
[[ "$(cat "$HOME/open-args")" == "$DEFAULT" ]] || fail "default app"
RUNNING_APPS="$APP" "$BIN/substo" app "My project.substo"
[[ "$(cat "$HOME/open-args")" == "$(printf '%s\n' -a "$APP" "My project.substo")" ]] || fail "document routing"

( cd "$(dirname "$APP")" && SUBSTO_APP_DIR="Substo Video.app/" "$BIN/substo" app "Photo.substo" )
[[ "$(cat "$HOME/open-args")" == "$(printf '%s\n' -a "$APP" "Photo.substo")" ]] || fail "relative app path"

# Check the fake recipient without printing the signed link in diagnostics.
opens() {
  rm -f "$HOME/open-args"
  "$BIN/substo" url "$1"
  [[ "$(cat "$HOME/open-args")" == "$(printf '%s\n' -g -a "$APP" "$2")" ]] || fail "URL routing"
}
if error="$(OPEN_FAIL=1 bash -x "$BIN/substo" url command 2>&1)" || [[ -z "$error" || "$error" == *"$KEY"* ]]; then
  fail "open failure leaked the key or gave no error"
fi
opens 'screenshot?out=/tmp/a b.png' "substo://screenshot?out=/tmp/a b.png&key=$KEY"
opens 'command' "substo://command?key=$KEY"
opens 'substo-dev://seek?t=3' "substo-dev://seek?t=3&key=$KEY"
# The key goes before a #fragment, in the query where the app reads it.
opens 'seek?t=3#here' "substo://seek?t=3&key=$KEY#here"
# A link that isn't Substo Video's never gets the key.
for link in 'https://example.com/?' 'file:///tmp/a' 'substox://seek?t=3'; do
  refuses url "$link"
done

# While an install swaps the app in, the launcher waits for it instead of
# starting a build of its own. A copy of it with a fake setup shows which.
LAUNCHER="$SCRATCH/launcher"
mkdir -p "$LAUNCHER"
cp "$SCRIPT_DIR/substo" "$LAUNCHER/substo"
cp "$SCRIPT_DIR/app-target.sh" "$LAUNCHER/"
cat > "$LAUNCHER/setup_mac.sh" <<'SETUP'
#!/usr/bin/env bash
touch "$(dirname "$0")/setup-ran"
exit 1
SETUP
SWAPPING="$SCRATCH/swapping/Substo Video.app"
( sleep 1; mkdir -p "$(dirname "$SWAPPING")"; cp -R "$APP" "$SWAPPING" ) &
[[ "$(SUBSTO_APP_DIR="$SWAPPING" bash "$LAUNCHER/substo" waited)" == "waited" ]] || fail "install swap"
wait
[[ ! -e "$LAUNCHER/setup-ran" && ! -e "$HOME/unexpected-command" ]] || fail "unexpected setup or process change"

# A regular executable or directory with the same name belongs to the user.
rm "$BIN/substo"
printf 'keep me\n' > "$BIN/substo"
if bash "$SCRIPT_DIR/install.sh" "$BIN"; then
  echo "FAIL: installer overwrote a regular file" >&2
  exit 1
fi
[[ "$(cat "$BIN/substo")" == "keep me" ]]
rm "$BIN/substo"
mkdir "$BIN/substo"
if bash "$SCRIPT_DIR/install.sh" "$BIN"; then
  echo "FAIL: installer replaced a directory" >&2
  exit 1
fi
[[ -d "$BIN/substo" && ! -L "$BIN/substo/substo" ]]

bash "$SCRIPT_DIR/install.sh" --help
if bash "$SCRIPT_DIR/install.sh" --unknown; then
  echo "FAIL: installer accepted an unknown option" >&2
  exit 1
fi
if bash "$SCRIPT_DIR/install.sh" "$BIN" extra; then
  echo "FAIL: installer accepted extra arguments" >&2
  exit 1
fi
echo "Installer tests passed."
