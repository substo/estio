# Phase 5 owner-controlled browser candidate

This candidate adds the same owner browser to Estio and Substo. Both fetched base branches pointed to `2e5d1cdde2ebec8c207050d538e1eaca2d15babf`. The candidate keeps that commit and all its migrations.

## Session flow

1. Open a browser from your approved cloud permission in Settings → Computer → Trends devices. Confirm the selected route and temporary browser consent.
2. Connect the selected Mac relay with the displayed command, or keep the selected Android relay online. The browser starts after the gateway confirms that route.
3. Sign in directly on the provider's page. Use the private display, keyboard, pointer or touch controls.
4. Select one supported public post or profile. Confirm the destination and send its canonical URL to Trends.
5. End the session to close the route and erase the browser profile.

The Mac remains the first choice. Its existing dedicated browser and **Send to Trends** command still use the local profile. The interactive cloud browser has a fresh profile for each session. The anonymous browser still allows one canonical document and uses its original capability checks.

## Implementation

- `POST /api/studio/trends/devices/cloud-browser/interactive` handles consent, connection, display, input, link selection, share and stop. Each request requires a same-origin HTTPS request, the active tenant, a direct member and the owner's original Clerk session. A Location admin can use the existing lease stop controls.
- Migration `20261219308000_studio_trends_interactive_browser` adds a mode marker and connection version to the existing lease. Owner, app, Location, device, grant version and connection version are checked before the relay opens. The gateway rechecks the bound lease, including a YouTube reconnect. Prior document claims keep their one-host scope.
- The interactive gateway applies the intersection of the device grant and platform destination list. Chromium also restricts top-level pages to approved provider hosts. Private addresses, other ports and unsupported destinations cannot route. The selected device resolves permitted names. The same gateway enforces bytes, connection counts and duration. Chromium caps intercepted requests and blocks media requests and downloads.
- The rootless Linux launcher uses a networkless Podman container, private namespaces, a read-only root and a temporary profile. The only host mount contains a per-session Unix socket. Its bridge connects only to the scoped gateway listener after checking the route. Chromium retains its sandbox and uses a private pipe.
- The authenticated display carries memory-only JPEG frames. Input carries bounded keyboard or pointer events. The worker keeps no browser recording, text log, cookie export or retained profile. Only an explicit link selection can return a canonical URL. Sharing uses the existing link-only intake and never starts a processing job.
- The runtime allows at most two sessions per web process. A prepared lease has 90 seconds to attach. A session lasts at most ten minutes. An eight-second owner inactivity limit closes lost display channels. Native logout routes and browser closure also close the session. Supported logout behavior still needs provider acceptance.

## Verification

| Check | Result |
| --- | --- |
| Focused Node and Chrome command below | 113 passed, zero failures or skips. |
| Installed Chrome 159.0.8154.108 | A synthetic native password form submitted through the Mac relay fixture. The fixture returned a cookie and redirected to a selected post. A different allowed host served an asset. The second profile had no cookie. Logout erased the first profile. |
| Synthetic network isolation | The Chrome fixture used loopback TLS, the real relay manager and Mac relay client, synthetic DNS and two socket bridges. Only the approved fixture hosts reached device DNS. A direct loopback trap and an outside host received no request. Route loss stopped the browser. The prior document fixture still rejected mixed public and private DNS. |
| Owner and tenant controls | Route tests rejected plain HTTP, other origins, foreign tenants, invalid inputs and missing authentication. Owner controls rejected a different account, app, Location or Clerk session. A revoked route closed the idle browser and rejected the next display request. |
| Shared UI | Estio and Substo passed at 1280 × 800 and 390 × 844. Tests covered owner scope, consent, keyboard focus, F6, Escape, link confirmation, phone viewport and a lost route. The UI used synthetic API responses. |
| PostgreSQL 17.10 | All 220 Studio migrations applied on private sockets. Device, SQL privilege and eight concurrency checks passed. Both runtime suites passed all 18 tests as `estio_app`. The role-free cluster applied all 15 Trends migrations and passed the SQL checks. |
| Prisma 6.19.2 | On a second disposable PG17 run, Prisma recorded the applied processing boundary and applied the byte-identical new migration. The second deploy found no pending migrations. Both ledger entries finished. |
| Types and source checks | Strict TypeScript on 20 explicit files and their imports produced zero diagnostics. The worker bundled with esbuild. Git whitespace checks passed. |

```sh
LC_ALL=C LANG=C node_modules/.bin/tsx --test --test-concurrency=2 --test-timeout=90000 \
  lib/studio/trends/devices/cloud-browser/*.test.ts \
  lib/studio/trends/devices/{service,route-handlers,store,switches}.test.ts \
  lib/device-tunnel/trends-relay*.test.ts studio/tests/trends-inbox-browser.test.ts
bash scripts/test-studio-trends-devices.sh
python3 scripts/local-heavy-work.py status
NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/tsc -p /tmp/estio-trends-interactive-tsconfig.json
git diff --check
```

The Prisma run used the same fixture and migration sequence. A scratch migration directory held the processing boundary and the new migration. The environment used explicit socket-only `DATABASE_URL` and `DIRECT_URL`. The TypeScript config extends the repository config with strict mode, ES2022, incremental mode off and the explicit changed source and test files. The full Next.js build and full project typecheck were outside this focused check.

## Release blockers

This Mac had no local Podman executable or running Docker daemon. The Linux launch arguments and worker bundle passed local checks. The target Linux container, Chromium sandbox, network namespace and process cleanup still need an end-to-end run. The Chrome fixture confirms the tested routes on macOS and does not establish Linux kernel isolation.

Real Clerk sessions, provider sign-ins, provider permissions and live Mac or Android routing still need authorized acceptance. Public-link sharing relies on the owner's public-link confirmation. The browser never receives an automated provider read grant through this feature.

Keep the new gates off. Follow [operator setup](t7-operator-notes.md#interactive-browser-candidate) when a disposable Linux host is approved. No production config, account, grant, device or service changed during this task.
