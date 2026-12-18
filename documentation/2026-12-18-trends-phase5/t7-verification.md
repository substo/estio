# Studio Trends Phase 5 T7 verification

18 December 2026 · Estio and Substo · `t3/complete-phase-five-subtasks`

Candidate `c9c4470171d3ce7a229d139aceb3fa4d9339bb19` merges T6 `995473e6` and canonical release `d2c4d3f5`. Local Git confirms that both are ancestors. The merge resolved the companion version to `studio-companion-110`. A source check and a synthetic heartbeat through `safeDeviceCapabilities` confirmed both Trends protocols and the existing private Claude allowance in the same report. The integration changed no Phase 5 migration bytes from T6 and changed no migrations that were already in the canonical parent.

## Application checks

| Check | Result |
| --- | --- |
| Focused Node regressions | 914 passed on the first 99-file run. It covered Trends Phases 1–5, relay and DNS isolation, WhatsApp and SMS authorization, the gateway separation, device policy, companion operations, subscription reporting, AI settings and the app shell. |
| Prisma import setup in the Node run | Two files stopped at import because the clean environment had no `DATABASE_URL`. All seven cases in `lib/ai/codex-device-auth.test.ts` and `lib/sms-relay/availability.test.ts` passed on retry with explicit URLs to a nonexistent private local socket. These cases required no database queries. |
| Wider Substo isolation suite | Two known baseline failures reproduced. The realm guard assertion stops at `setGenerationSourceAction`. The push subscription ownership test lacks a `./targets` stub. The shared header action passed in the full run and on its own. The affected sources and tests are identical to the canonical parent. See [canonical allowance evidence](../2026-12-18/ai-subscription-usage.md). |
| Middleware authorization | The existing WhatsApp and tenant route assertions passed, including the route matcher regression fixed in `54121918`. |
| Strict TypeScript | Zero diagnostics with 116 explicit files and their imports. The config included the TS and TSX files changed from either parent, the companion entry point and the repository declarations. |
| Chrome UI fixtures | 22 passed with no skips on Google Chrome 159.0.8154.108. Estio and Substo ran at 1280 × 800 and 390 × 844. |
| Companion and Android | The Mac companion entry point rejected three invalid command forms before loading credentials. Shell syntax passed for the companion LaunchAgent and Android Gradle wrapper. Android source and build files are identical to the T3 checkpoint, which passed `testDebugUnitTest` with 8 relay policy and 8 tunnel routing tests. |
| Git | `git diff --check d2c4d3f5 HEAD` and `git diff --check` passed. |

The Chrome runs used real components with synthetic response stores. They covered populated, empty and off states, keyboard opening and closing, focus return, viewport overflow, replay after lost replies, stale transcript conflicts, and route and consent disclosures. They also covered detached Knowledge review, the Content transcript disclosure and the existing Mobile tab link. The fixture substituted the bodies of the existing Computers and Mobile panels. Separate Chrome relay fixtures in the Node run used loopback servers and synthetic DNS. They covered profile isolation, subrequest denial, access prompts, media response denial, revocation and route loss mid-response.

The direct route fixture called the exported processing `GET` and `POST` and Devices `GET` in both editions. It used the real route wrappers, Trends access and membership reads, SQL stores, and `estio_app`. It supplied the Clerk identity, app host, active Location selection and impersonation context as test inputs. It checked the default-off processing response and device summary, missing and stale tenant headers, foreign Origin, nonmembership, impersonation, missing consent, a successful confirmation and exact replay to one job. Fixture confirmations queued synthetic jobs. No worker ran them. This is direct route wiring evidence with real SQL and a synthetic session. Signed-in Next.js rendering and Clerk middleware remain separate acceptance checks.

### Commands

The Node run used `LC_ALL=C LANG=C` and an isolated home. Its file list selected non-database `*.test.ts` under `lib/studio/trends`, device tunnel authorization, policy and relay tests, SMS authorization and unlink tests, the Trends Mac and Library summary tests, Studio device policy and HTTP tests, and the changed allowance, settings and shell suites. The initial command used `tsx --test --test-concurrency=4 --test-timeout=90000`. The rerun provided explicit local socket-only URLs.

```sh
LC_ALL=C LANG=C node_modules/.bin/tsx --test --test-timeout=90000 \
  studio/tests/trends-inbox-browser.test.ts studio/tests/trends-monitor-browser.test.ts
python3 scripts/local-heavy-work.py status
NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/tsc -p "$t7_config"
bash -n scripts/studio-companion-launchagent.sh
bash -n SIMRelay/simrelay-android/gradlew
git diff --check d2c4d3f5 HEAD
git diff --check
```

The temporary TypeScript config extended the checkout config with `strict: true`, `target: ES2022`, `incremental: false`, an empty `include` and the explicit file list. The local heavy-work gate reported no active job before the checks. The browser screenshots and raw logs use synthetic data. They are in the T7 scratch directories under `/tmp`. This page is the durable evidence record.

## PostgreSQL and Prisma rehearsal

PostgreSQL 17.10 ran in two fresh disposable clusters with private Unix sockets and TCP disabled. Prisma 6.19.2 used `LC_ALL=C LANG=C` and explicit local `DATABASE_URL` and `DIRECT_URL`. The migration process ran as the synthetic schema owner. Runtime checks ran as `estio_app`.

1. Reuse the CRM and Studio fixtures and baseline sequence from `scripts/test-studio-trends-processing.sh`. Apply 214 Studio migrations after the base Studio schema, ending at `20261219302000_studio_trends_recommendation_preferences_feedback`.
2. Copy the real Prisma schema and the applied boundary migration into a scratch migration directory. Copy each of the five Phase 5 migration directories and compare its SQL byte for byte with the candidate.
3. Use `prisma migrate resolve --schema schema.prisma --applied 20261219302000_studio_trends_recommendation_preferences_feedback` to record the already-applied synthetic baseline marker. Run `prisma migrate deploy --schema schema.prisma` twice. Prisma applied the five files in the [operator order](t7-operator-notes.md#release-and-migrations). The second run reported `No pending migrations to apply.` The ledger contained the baseline marker and five successful migrations, with zero unfinished or rolled-back rows.
4. Run `STUDIO_TEST_DATABASE_URL="$app_url" STUDIO_TEST_FIXTURE_DATABASE_URL="$owner_url" DATABASE_URL="$app_url" DIRECT_URL="$app_url" node_modules/.bin/tsx --test lib/studio/trends/processing.db.test.ts` with the T5 socket and fixture marker. All seven cases passed, including race, reconnect, capacity, stale evidence, authority loss, exact replay and the direct Library summary path. In a separate database copy, apply `trends-devices-fixture.sql`, `trends-devices-assertions.sql` and `trends-devices-runtime-assertions.sql` from `studio/tests/`. Both device assertion scripts passed.
5. Restore the pre-inbox, owner-only dump on a fresh cluster. Record the applied `20261219295000_knowledge_watch_collectors` boundary marker and use Prisma for the 14 Trends migrations. Both the ordered deploy and repeat no-op passed. The fixture confirmed that `anon`, `authenticated`, `service_role` and `estio_app` were absent. Device consent assertions passed. Catalog checks found zero non-owner EXECUTE grants on the Trends device and processing functions.

This tests the Phase 5 upgrade and ledger behavior against a synthetic Studio baseline. It does not rehearse a new full CRM installation or use a copy of production data. The unchanged T4 fixture record covers device service concurrency and the prior Chrome isolation checks.

## Acceptance status

T4 provides a single anonymous, canonical HTTPS document visit bound to one owner lease. The fixture verified this limited behavior. Interactive sign-in, Linux production isolation, platform capability, and tests on real Macs and Android phones remain open.

Real user acceptance, pairing, Send to Trends, footage uploads, transcription, subscription generation and WhatsApp and SMS device smoke checks remain open. No account sign-in, device installation, production probe, release publication, platform call, paid service or live switch or grant change took place during T7.
