# DearBuild 3.2j2b · Library Review through Chrome, Caddy and Next

The [current runtime test](serving-review-runtime.md) replaces the test admission table below with the release lock and local serving evidence. Authentication and capture remain simulated.

Local test on `t3/offline-browser-proxy-test` from `f84bccb7066ab0d210ba1c0fab83e1176b75781c`. **Keep Review disabled.** The application still has no approved source of launch or capture evidence.

## What runs

The [browser test](../../tests/dearbuild-review-runtime/browser.test.ts) combines the [reserved picker](reserved-picker-journey.md) and [proxy checks](review-proxy-rules.md). Each slot gets a fresh test process, production-mode Next fixture, browser profile, certificate and PostgreSQL cluster. Only the private Unix socket accepts database connections. The [runner](../../tests/dearbuild-review-runtime/run.py) archives the Git index. It copies both Prisma packages privately and checks paths and the sole default generator before validation and generation.

Chrome opens `https://estio.co/dearbuild` through a local [CONNECT tunnel](../../tests/dearbuild-review-runtime/tunnel.fixture.ts). Only `estio.co:443` can connect. The destination is always the disposable Caddy listener on IPv4 loopback. Chrome uses the temporary certificate's public key pin. Public resolution and service workers are disabled. The tunnel leaves TLS, Host, SNI, cookies and Fetch Metadata intact. Caddy offers `h1 h2` and applies the checked-in Estio matcher and port rule verbatim.

The [fixture](../../tests/dearbuild-review-runtime/runtime.fixture.ts) builds five routes with stock Next and the original middleware. The [test routes](../../tests/dearbuild-review-runtime/browser-routes.fixture.ts) serve two small documents and the existing split browser bundle. The Library POST calls the original fixture's render service. Only a successful reservation supplies the public render ID. The Review route calls the same injected handler. Owner history uses the unchanged Product memory route.

## Evidence boundary

- Clerk, the initial Location cookie, host signals, saved-source list, merge receipt and document observation are synthetic. The test seeds an Estio platform administrator with owner membership. Studio access, Review authorization, database locks and writes use the real services.
- The [admission reader](../../tests/dearbuild-review-runtime/evidence.fixture.ts) samples an independent fixture row and locks it for share during the transaction. The rendering record is separate. The publication uses the fixture's Next build ID, slot and synthetic revision, fingerprint, timestamp and generation.
- Before opening the tab, the test fixes the expected keyboard placement, comment, goal and event ID. The test supplies one editor UUID. The observer derives the session correlation from the successful Exchange and the protected session cookie. It writes the independent capture before Save. Only assertions use the digest of a submitted Note.
- The browser counts JavaScript calls. The [Node observer](../../tests/dearbuild-review-runtime/ingress.fixture.ts) counts incoming POSTs before Next processing. The test handler records request and receipt digests. After a successful commit it signals the tunnel to close before forwarding the reply. Each transport copy loses its reply until the explicit retry.
- Chrome can discard an empty error response or display a local error page. The fixture checks empty route denials before browser handling. Browser checks cover status, redirects, transfers and subsequent actions.

## Reproduce

Use the Mac's existing canonical dependencies, Chrome, PostgreSQL 17 tools and Homebrew OpenSSL. Set `CADDY_BIN` to an absolute path for the verified [Caddy 2.10.2 executable](filing-proxy.md#local-verification). Leave ports 3001 and 3002 free. Stage test edits before running. The tests download nothing.

```zsh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 python3 tests/dearbuild-review-runtime/run.py --browser
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 python3 tests/dearbuild-review-runtime/run.py
node --test scripts/caddyfile-contract.test.mjs
git diff --check
git diff --cached --check
```

## Results on 3001 and 3002

Staged test tree `f8355ead07ca165c9dccc94c40cc89ff8f3bad01` passed **11 browser tests per slot, 22 total, with zero skips**. The same tree passed all 14 TLS runtime tests and five Caddyfile contracts with zero skips. Focused strict TypeScript and Git whitespace checks passed. The run used Node 26.6.0, TypeScript 5.9.3, Next 15.5.10, Chrome 159.0.8154.108, Caddy 2.10.2, Prisma 6.19.2 and PostgreSQL 17.10. Prisma retained the existing required-field `SetNull` warning.

- At 1280 × 844, Enter launched Begin and the native form. Collect, Issue, Exchange and three checks succeeded. Enter selected the real **Add source** control. The editor accepted a multiline Unicode comment and a goal.
- In each run, the first Save made one JavaScript call. Two identical requests reached the handler. Both replies were lost. Enter on **Try again** made one more call after a fresh Check. All three request digests matched the predeclared draft. All three receipt digests matched the original event ID and insertion time. Each database held one note.
- **Done** sent one End. The protected cookie and session ticket disappeared. The editor and marker cleared, focus returned and the normal Add source dialog worked. A fresh synthetic owner without a Location cookie read the original through Product memory on that slot. Placement, text, goal, release and timestamp matched.
- No job, approval, conversation, map record, memory event, filing, consent or routing record appeared. Build controls stayed unchanged.
- Ordinary Library GETs before launch and during an active Review received no handshake, picker, render ID or proof. Transferred scripts and styles matched the emitted assets. Documents and assets received no Review cookie. Both tabs had empty script-visible cookies, local and session storage, IndexedDB and Cache Storage after End.
- A simulated Clerk redirect and impersonation blocked Begin. Query variants failed. Chrome refused the trailing-slash redirect. An artifact timestamp off by one microsecond blocked the form. Closing that tab canceled the reservation. No alternative launch followed.
- Changing the generation or editing the goal after capture denied Note. Membership revocation denied the preceding Check and prevented Note. These denial cases dispose of the browser contexts and database. They do not prove immediate server-side deletion of a denied session.

## Limits

The five-route fixture uses the real browser launcher, receiver, Library header, editor and verified Note transport. The [bundle helper](../../tests/dearbuild-picker/review-page-bundle.ts) substitutes selected Studio dependencies. The test does not verify the full application's hydration, Flight, production chunk layout, real sign-in, Cloudflare or original ingress before normalization.

The next checks need independent capture and deployment evidence across commit, switch and rollback. HTTP cannot prove visible pixels or continued tab presence. The tests used no shared database, real credentials, harness, agent, provider, public endpoint, full application build, activation or deployment.

## Combined verification

Local candidate `0d5ee3ae` includes the browser journey from `30c0453f` and the [approval migration](guidance-review-storage.md). Source tree `174eac4e79ea1d878bdebe979fb9e6fb48aa3a65` passed the browser repeat with Caddy 2.10.2. All 11 checks passed on each slot, with zero skips. Each database retained one note through reply loss and retry. Ordinary visits received no Review client or proof. All five Caddyfile contracts passed. The same fixture limits apply.
