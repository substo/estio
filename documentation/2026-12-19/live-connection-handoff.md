# Live connections and tab updates · 19 December 2026

## Findings

Two established Caddy loopback connections continued to send data from the old web slot. Socket metadata did not identify the routes. Four long-lived read feeds sent heartbeats every 20 seconds without checking deployment state. They could keep a retired slot busy indefinitely. The old notification bell also closed its EventSource on the first error, disabling native reconnect.

The main layout explicitly omitted the update guard on Substo. Its old check used an Estio-only endpoint. Both the guard and global error boundary could reload on a stale action without checking for unsaved work.

## Changes

- Follow [the release procedure](../release-workflow.md#live-connections-and-tab-updates). Only the published build can advertise an update. Existing host and workspace authorization still applies.
- The shared header offers a compact update control. It opens a confirmation with **Later** and **Refresh tab**. It does not replace the page or retry a write when a new release appears.
- The old slot finishes notification, conversation, viewing and prospecting event feeds on the next drain check. The response asks the browser to retry in 1–3 seconds. Actual reconnect time depends on the network and browser. A normal handoff preserves event IDs. Viewing sessions without a first event can catch up from a 60-second time cursor. Replay stays within existing history limits. The notification bell refreshes its snapshot after reconnect.
- A failed soak signals only the rejected candidate after routing returns to the previous slot. Normal deploys preserve the existing guarded drain and acceptance rules. No schema, cron, Mac application or billing changes.

## Local verification

All 164 Node tests and 33 Python tests passed. The gated TypeScript check covered changed files and their imports with zero diagnostics. Shell syntax, the extracted remote switch, CRM entrypoint, bundled watcher and whitespace checks passed. The route fixtures exercised planned handoff, client abort and delayed Redis subscriptions. An older conversation assertion expected English text in the page itself. The test now verifies the scope link and both current vocabulary labels.

Synthetic Chromium exercised the real update guard, shared header and notification bell with fixture data and stand-ins for unrelated controls. Both editions passed at 320, 390 and 1360 pixels wide. Tests covered no update, a new release, a failed check, a return to the original build, stale actions, notification reconnect, focus return, Enter, Escape, Later, retained draft text and one explicit refresh. No horizontal overflow occurred in these fixtures.

A separate loopback HTTP test used the stream drain code and native Chromium EventSource. A partial marker left the stream open. After a valid marker, the second request carried the previous event ID. The two measured reconnects took 2.56 and 2.82 seconds with a 100 ms fixture poll. Production polls every five seconds. The tests used no live accounts, external requests or production records.

## Keeper acceptance and rollback

1. Use the clean canonical migrate-only workflow. Verify Estio health and version, Substo home and both signed-in headers. Keep Substo health and version at 404. Confirm each signed-in update check returns only a boolean for current and synthetic previous build IDs. Anonymous comparison must not return a decision.
2. Check one active CRM worker, retirement and two healthy samples after lease release. Older tabs may need a one-time refresh after saving work. Do not disconnect active users or bypass the gate.
3. At the next ordinary cutover, check a tab opened on this release. Confirm one reconnect, an update control, retained edits and an idle old slot. Avoid a second deployment just for this check.
4. If needed, revert through a reviewed canonical release. Keep the existing guard, worker acknowledgments and two-sample gate. A rollback to old code restores its manual refresh limitation.
