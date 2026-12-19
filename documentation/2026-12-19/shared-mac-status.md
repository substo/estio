# Shared Mac connection status

The task branch started from `origin/release/studio-go-live` at `f502e7fc`.

CRM and Studio now stream a connection snapshot into the shared header for eligible Estio and Substo admins. The read uses the active Location, app, session and device owner. It returns connection state and timestamps. The card expires by the earlier of the heartbeat deadline or one minute. A visible tab rechecks on expiry or resume. The popover uses the current snapshot when it opens. Recheck and Open Devices remain in the popover during a read or after an error.

Removed the device inventory reads and status panels from Studio Overview, Imported and Watched channels. Removed the generic Mac status from Build, subscription usage and drawing progress. Build still gives worker recovery steps. Shoot still shows queue, narration, edit and error states. Trends keeps the selected route's processing and subscription guidance. Devices retains its controls and shows missing video tools and Claude sign-in under Setup and checks.

## Verification

- **86 focused tests passed.** These cover the shell, status policy, route and session checks, Devices, source assistants, video assembly and Trends static rules.
- **25 Chrome fixtures passed.** The two Mac tests cover refresh, expiry, resume, concurrent rechecks, delayed and failed reads, a stale tenant response, tenant and session switches, and member access. Both apps and products were checked at 1440 × 844 and 390 × 844. Studio Overview, Imported and Watched channels were checked with and without records. The fixtures checked keyboard opening, Tab, Shift+Tab, Escape, focus return and the Devices destination. The other 23 tests cover Trends inbox and monitoring.
- **Eight PostgreSQL cases passed.** They executed the snapshot SQL from `lib/studio/workspace/mac-status-server.ts`. A fresh heartbeat with missing Claude sign-in and blocked processing took precedence over stale, draining and future reports. The cases confirmed exclusion of revoked devices and devices from other accounts, apps and Locations. The test cluster was stopped and removed.
- **TypeScript diagnostics affect other files.** `npm run typecheck` found zero diagnostics in the changed files.
- **67 Build tests passed.** One existing test failed. It expects WhatsApp Settings under CRM. The current mapping puts it under shared account settings.

The Chrome fixtures use synthetic server snapshots and routed responses. Signed-in release latency and live companion behavior remain unverified. All work and verification took place locally.
