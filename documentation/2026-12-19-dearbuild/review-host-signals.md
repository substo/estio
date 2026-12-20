# DearBuild 3.2c2b2 — Live Review hosts

**Local candidate only. Keep Review disabled.** Branch `t3/reviewhost-live-bridge` starts at `57897fed232ac5ef800ddddcf2e1514520917cfc`. This covers item 5 of the [host gate](review-host-gate.md). No application page imports the [hook](../../lib/build/review-host-signals.ts). It imports only a type from the [handshake](../../lib/build/review-handshake.ts).

## Contract for both tabs

- Mount one `useReviewHost` per eligible document. Pass the original private server hint and the literal path. For `/studio/library`, pass `renderedLocationId` from `useStudioTenantHeaders()["X-Studio-Tenant"]` inside the authorized Studio provider on every render. Never substitute the hint for this value. DearBuild takes no rendered tenant.
- Wait for a non-null host. Call `host.current()` again immediately before use and after each wait. The hook checks the loaded, signed-in `useAuth()` values, live Clerk user, active unexpired session, actor and Clerk status. Direct Clerk events can catch changes between React commits. An observed mismatch, logout, loss of readiness or changed tenant ends the host permanently, even after reversal.
- The initial document must finish loading. Both tabs privately read [tenant-context](../../app/api/studio/tenant-context/route.ts). The GET uses same-origin mode and credentials, no cache, no referrer and no redirects. It sends no tenant selector. The hook requires the current private, no-store JSON response, including the exact two-field serialization and `studioUnavailable: false`. A changed serializer will need a matching test and reader update.
- Focus, visibility return and ordinary pageshow suspend the host until a fresh match. Blur and hiding alone preserve it so opening Library can succeed. Reads run one at a time. An intervening event requires another read. An older success cannot restore readiness and any observed denial ends the host. A read has eight seconds. A successful sample expires after 60 seconds from request start. A background refresh starts 40 seconds after success while the prior sample remains valid. These are local pilot choices.
- Navigation, history changes, pagehide, freeze, persisted pageshow and unmount abort the host and cancel reads. Reload and history entries cannot restart it. The hook keeps comparison values in memory only. Do not copy them into storage, markup, logs, URLs, analytics or messages.

The browser cannot read the HttpOnly selection. The resolver can return a fallback even if the cookie disappeared. A matching read provides no permission. Preserve the explicit cookie check and independent authorization for each [Review POST](review-endpoint.md). Never select a Location for Review. Server changes can remain invisible between reads. React can combine updates. Background timers can run late. During initial handoff, a required recheck cancels the attempt. An established session now [pauses during revalidation](review-revalidation.md). Start a fresh launch after denial.

## Separate ingress and page handoff

1. Verify the original method, raw request target, forwarding and HTTPS at trusted ingress before normalization. Strip untrusted markers. Keep document responses private and uncached. Complete the [ingress and page checks](review-host-gate.md) independently before connecting either page.
2. Keep the existing DearBuild administrator gate independent of Location. Omit Review without a valid full-document hint. Preload the launcher only for eligible visits. Invoke it synchronously from the trusted click. Preserve workspace links and drafts.
3. Preserve Library access and the exact unfiltered sources view. Verify the initial top-level document, exact opener, referrer, history and navigation before importing the receiver. Call it once. Check actual HTML, Flight, preload and network behavior for ordinary visits. Keep release verification, picker loading and note work separate.

## Offline evidence

**70 tests passed with zero skips.** Node 26.6.0 and Chrome 159.0.8154.108 ran 45 browser cases and 25 existing tenant, access and routing tests. Strict targeted TypeScript and Git whitespace checks passed. No full build, worker, activation, shared database, publication or deployment was involved.

The [Chrome tests](../../tests/dearbuild-picker/review-host-signals.browser.test.ts) use [React Strict Mode and the Studio provider](../../tests/dearbuild-picker/review-host-signals.test.fixture.tsx). Only the Clerk hooks are simulated in the bundle. Playwright intercepts documents, private tenant reads and Review responses. Service workers are blocked. The two tabs run the actual launcher and receiver through Issue, Exchange, Check and End. A separate Check denial blocks readiness despite matching tenant reads.

Cases include auth hydration, impersonation, logout, session and account changes, tenant changes and reversals, malformed and redirected responses, lifecycle events, late reads, unmount and a held Check. The fixture simulates visibility, restoration and clock changes. It exercises real popup, history and reload behavior. It does not establish physical tab focus behavior, a real back-forward cache restore, mobile support, live Clerk, Next delivery, proxy behavior or a server transaction.

Run from the checkout with the canonical dependency link used only for reads. The focused run needs no Prisma generation or database.

```zsh
set -e -o pipefail
python3 scripts/local-heavy-work.py status
scratch=$(mktemp -d /tmp/dearbuild-signals.XXXXXXXX)
trap 'rm -rf "$scratch"' EXIT
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > "$scratch/offline.cjs"
cat > "$scratch/focused.json" <<JSON
{"extends":"$PWD/tsconfig.json","include":["$PWD/tests/dearbuild-picker/review-host-signals*.ts*","$PWD/lib/build/review-host-signals.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true,"typeRoots":["$PWD/node_modules/@types"],"types":["node","react","react-dom"]}}
JSON
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p "$scratch/focused.json" --pretty false
nice -n 18 node --v8-pool-size=2 --require "$scratch/offline.cjs" --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/review-host-signals.browser.test.ts lib/auth/{active-location-policy,tenant-context}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts | tee "$scratch/results.log"
grep -q '^# skipped 0$' "$scratch/results.log"
git diff --check
```
