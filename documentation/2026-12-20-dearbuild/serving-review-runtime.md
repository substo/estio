# DearBuild 3.2k2b · Library Review under publication admission

**Local fixture only. Keep Review disabled.** The application still supplies null evidence. The test changes no proxy, deployment, schema or authentication policy.

## What connects

The [earlier browser test](browser-proxy-journey.md) used a test table. The [runtime suite](../../tests/dearbuild-review-runtime/run.py) now runs the [serving adapter](../../lib/build/serving-review-evidence.ts) with the actual [publication gate](publication-admission.md) and [local release reader](../2026-12-19-dearbuild/release-evidence.md).

- The [database fixture](../../tests/dearbuild-review-runtime/database.fixture.ts) creates a disposable cluster on a private Unix socket. A non-login owner installs the migration. The Next process uses `estio_review_app`. Only `estio_review_operator` closes and opens the gate. Neither login can read the table directly. The harness hands off just the generation once per opening, outside the request path.
- The [build fixture](../../tests/dearbuild-review-runtime/runtime.fixture.ts) replaces one fixed root literal in a private copy of the reader. Each web process runs in the selected slot. The live link, manifest, marker, fingerprint and Next build ID are files under that private root. No application override exists.
- At Node request start, the [ingress observer](../../tests/dearbuild-review-runtime/ingress.fixture.ts) records the exact target, method, action, receiving port and current opening. It checks the preconfigured destination against the socket. For Library it observes the raw form bytes without starting the stream. The handler compares its own bytes before calling the service.
- Separately, the process reads its build ID and computes a [fingerprint](../../tests/dearbuild-review-runtime/artifact.fixture.ts) at startup. This covers the two emitted route entry points, the Library template and the split browser assets. The [responder](../../tests/dearbuild-review-runtime/evidence.fixture.ts) checks these files again. It resolves the reviewer and Studio access separately from the service scope. The render uses the checked template with only the public render ID inserted. Chrome checks the transferred HTML, scripts and styles.
- The service takes its own gate sample and local file observation after waits. Neither reader receives that result. The original transaction reaches the shared lock. The [browser test](../../tests/dearbuild-review-runtime/browser.test.ts) still prepares the draft independently and binds it to the observed Exchange before Save. The Note body digest in the route serves only as a test assertion.

## Stock Next URL

Before changing the adapter, a temporary diagnostic classified original handler URLs on both slots. Next 15.5.10 passed `https://localhost:3001` or `https://localhost:3002` plus the target. The original adapter required the exact public URL. All 14 baseline TLS tests passed with the earlier fixture reader.

The disconnected adapter accepts a listener URL only inside the original Node request context. The trusted route binds its actual Request before the service starts. Each sample checks object identity, response and socket pairing, the exact port, raw target, action and public HTTPS authority. A missing or rejected binding cannot authorize a listener URL. Outside observed Node requests the original exact public URL rule still applies.

The first integration run admitted the initial sample and denied the transaction recheck. With Node 26.6.0, consuming the Next body stream cleared `IncomingMessage.socket`. A separate loopback stream probe reproduced this. The adapter checks the captured socket against the response and its original request on every sample. When the request socket becomes null, it also requires a complete, fully read body and the identical Node client socket. An aborted request or a closed response fails.

## Reproduce

Use the [verified temporary Caddy 2.10.2 executable](filing-proxy.md#local-verification). Set `CADDY_BIN` to its absolute path. Stage changes first. Keep 3001 and 3002 available. Use the existing Mac dependencies, Chrome, PostgreSQL 17 tools and OpenSSL.

```zsh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run build nice -n 18 python3 tests/dearbuild-review-runtime/run.py --all
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run build nice -n 18 python3 tests/dearbuild-review-runtime/run.py --listener-only
node --test scripts/caddyfile-contract.test.mjs
git diff --check
git diff --cached --check
```

## Results

Staged code tree `67c38f495c39153e955f3ef38e1fa048848719c2` passed 16 TLS tests, 14 Chrome tests per slot, 14 direct listener controls and 129 serial regressions. All five Caddy contracts passed. No test skipped. Focused strict TypeScript and Git whitespace checks passed. Prisma 6.19.2 retained the existing required-field `SetNull` warning. Chrome 159.0.8154.108 used local TLS Caddy 2.10.2. PostgreSQL 17.10 accepted only private socket connections.

- On each slot, Begin, form render, Collect, Issue, Exchange and Check succeeded. Chrome selected Add source by keyboard. One Save reached the handler twice. Both replies were lost. An explicit retry sent the same bytes and recovered the original receipt. Each browser database held one note with the expected release, placement, comment and goal.
- End removed the ticket and protected cookie. A fresh owner session read the original note through Product memory without a Location cookie. Ordinary Library GETs before and during Review transferred no Review client or proof. Build controls stayed unchanged. No work, conversation, map record, memory event, filing, consent or routing record appeared.
- Two concurrent Begin requests exchanged responder identities. Both received empty denials. Missing listener binding, unknown fields, wrong slot, incorrect route build, URL variants and a one-microsecond render mismatch also failed. The disabled middleware and null-evidence route stayed closed.
- The closed gate, a changed source fingerprint, an edited goal and revoked membership prevented another save. Restoring the same link and publication after closure produced a fresh generation. The earlier tab could not save. No fallback followed.

## Limits

The revision is the staged Git tree. The timestamp, preceding release, route metadata, startup handoff and Studio merge receipt are fixture inputs. The operator uses a startup report in place of a real uncached deployment probe. The test does not verify every server chunk, release lease, edge transformations or production listener isolation. The rollback withdraws and restores the local link under a closed gate. It does not switch live traffic.

Clerk, the Library data, host signals and capture are synthetic. This test cannot prove a real user's identity, continued visibility or independent production capture. The fixture builds only its isolated Next routes. No live service, shared database, agent work, activation or deployment participates.

## Combined verification

Local candidate `30670b9d` includes the runtime changes from `150310dc` and the [private evidence migration](guidance-evidence.md) from `232a6008`. The combined run used the committed tree `f73f2dfe`. The isolated runtime command with `--all` passed 16 TLS tests, 14 Chrome tests on each slot and 129 serial regressions. All five Caddy contracts passed. No test skipped. Focused strict TypeScript passed. The direct listener results above come from the earlier task run.

The tests used a temporary verified Caddy executable, private Prisma generation and disposable PostgreSQL. The existing `SetNull` warning remains. No application deployment or live traffic took part.
