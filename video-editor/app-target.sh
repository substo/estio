# Shared by the launcher and installer. Studio.app can have the same ID as
# Substo Video, so neither the bundle identifier nor the URL scheme is enough.
SUBSTO_TARGET="${SUBSTO_APP_DIR:-$HOME/Applications/Substo Video.app}"

SUBSTO_TARGET="${SUBSTO_TARGET%/}"
# open -a treats a bare filename as an application name.
[[ "$SUBSTO_TARGET" == /* ]] || SUBSTO_TARGET="$PWD/$SUBSTO_TARGET"

check_substo_target() {
  local plist="$SUBSTO_TARGET/Contents/Info.plist"
  local name
  name="$(basename "$SUBSTO_TARGET" | tr '[:upper:]' '[:lower:]')"
  if [[ "$name" != *.app || "$name" == studio.app || -L "$SUBSTO_TARGET" ]]; then
    echo "Choose a Substo Video.app path in SUBSTO_APP_DIR. Cannot use $SUBSTO_TARGET." >&2
    return 1
  fi
  if [[ ! -e "$SUBSTO_TARGET" && "$1" == install ]]; then return 0; fi
  if [[ ! -x "$SUBSTO_TARGET/Contents/MacOS/substo-app" ||
        ! -x "$SUBSTO_TARGET/Contents/MacOS/substo" ||
        "$(plutil -extract CFBundleIdentifier raw "$plist" 2>/dev/null)" != com.substo.video ||
        "$(plutil -extract CFBundleName raw "$plist" 2>/dev/null)" != "Substo Video" ||
        "$(plutil -extract CFBundleExecutable raw "$plist" 2>/dev/null)" != substo-app ]]; then
    echo "Cannot verify Substo Video at $SUBSTO_TARGET. Check SUBSTO_APP_DIR or run substo setup with a new Substo Video.app path." >&2
    return 1
  fi
}

# Launch Services can reuse a different running copy even with open -a.
# Query AppKit without activating an app or changing its registration.
check_running_substo() {
  local running path
  if ! running="$(osascript -l JavaScript -e '
    ObjC.import("AppKit")
    const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.substo.video")
    const paths = []
    for (let i = 0; i < apps.count; i++) {
      const path = ObjC.unwrap(apps.objectAtIndex(i).bundleURL.path)
      if (!path) throw Error("Unknown application path")
      paths.push(path)
    }
    paths.join("\n")
  ')"; then
    echo "Cannot check running copies of Substo Video. Check macOS app access and try again." >&2
    return 1
  fi
  while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    if [[ "$path" -ef "$SUBSTO_TARGET" ]]; then
      [[ "$1" == launch ]] && continue
      echo "Save your work and quit $path before rebuilding it." >&2
    else
      # An install never activates the app. It can update an idle target.
      [[ "$1" == install ]] && continue
      echo "Save your work and quit $path before using $SUBSTO_TARGET. Both use com.substo.video." >&2
    fi
    return 1
  done <<< "$running"
}
