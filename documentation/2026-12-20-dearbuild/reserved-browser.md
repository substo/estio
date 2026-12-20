# DearBuild Review · Reserved Library browser client (3.2i)

**Offline candidate only. Keep both Review settings off.** No application page starts this protocol. Production POST evidence stays null. No save callback, Note request, schema change or deployment is included.

## Host handoff

Use the [typed handshake](../../lib/build/review-handshake.ts) and [browser transport](../../lib/build/review-reservation.ts) only after separate authorization of each host. Follow the [private HTTP contract](launch-http.md) and [delivery prerequisites](review-delivery-path.md). Never select a Location for Review.

1. Supply one live [ReviewHost](../2026-12-19-dearbuild/review-handshake.md) per document. Use comparable, non-secret account, session and selected Location identifiers. Abort on any change, including a change back. Abort on disposal or loss of eligibility. Report known revalidation synchronously on both edges. An unexplained missing identity stops the attempt.
2. On the exact DearBuild page, await `prepareReservedLibraryReview(host)` before enabling a native button. Leave it disabled on an absent result or an aborted signal. Call `attempt.launch(event.nativeEvent)` synchronously on the trusted click, before disabling the button or awaiting anything. Enter, Space and pointer use one path. A true result means only that the opener sent the selector.
3. Connect Cancel to `attempt.cancel()` during startup. Cancel unused preparations on disposal. The signal ends on completion too. Prepare a new attempt for each new action. Never retry a lost response. Escape in either tab stops a pending Begin. The client closes only a pristine original blank.
4. Only the original eligible Library POST render may supply the public render ID. Pin the saved-source view, shell and ID in the host. Abort on replacement. After hydration, call `receiveReservedLibraryReview(host, renderId, ready, suspensionChanged)` once. Preserve the target name until the handshake compares and clears it. Never call a second receiver on failure.
5. The synchronous `ready(review, signal)` follows Exchange and the initial Check. Register abort cleanup first. Disable actions during suspension. Call `review.check()` after further waits and before use. Call `review.end()` once on deliberate exit while authorized. Clear the UI on abort even if End fails. An uncertain result can leave a ticket until expiry.

The opener creates a fresh unnamed blank and submits only the public commitment through the native form. It monitors the blank for at most four seconds. The exact window and both live documents must match before the receiver acknowledges a fresh challenge on its port. Only that port carries the seed. Collect sends it once with the render ID. The receiver bounds the reply to 64 lowercase hex bytes. It sends the opener a digest that binds the reference to an independent tab proof. Neither input crosses that port. It drops the reference after starting Exchange. Both ends require the reserved selector range. Startup has a 15-second deadline. The ten-minute session limit starts before Exchange. A known pause can last at most 15 seconds and cannot extend the session.

Keep credentials out of URLs, names, page data, logs, traces and storage. The browser hides Set-Cookie from script. Verify cookie attributes and log exclusions at the server and proxy. Same-origin scripts and host subscriptions must be trustworthy. These checks cannot certify visible pixels, immediate remote revocation or deployment continuity.

## Offline evidence

The final gated run passed **190 tests with zero failures and zero skips**. Strict targeted TypeScript and Git whitespace checks passed. The run used Node 26.6.0, TypeScript 5.9.3, Prisma 6.19.2, PostgreSQL 17.10, Next 15.5.10 and Chrome 159.0.8154.108 with GPU disabled. All six Enter, six Space, six immediate pointer and six held pointer launches reached Check. All 12 keyboard forms omitted `Sec-Fetch-User`. The real handler completed a reserved session through End. The cookie and database ticket were gone afterwards. Existing handshake, host, notes transport and launch HTTP tests passed.

The [delivery suite](../../tests/dearbuild-ingress/delivery/delivery.test.ts) bundles the real client without source edits. A separate form-first comparison remains in the fixture. The disposable ticket mock issues selectors in the reserved range. Its in-memory store simulates authority and publication.

The [handler suite](../../tests/dearbuild-ingress/delivery/reserved.browser.test.ts) uses Chrome through the existing loopback TLS fixture. It passes browser headers and bodies to the render service and injected handler. It simulates forwarding, Clerk, framework request state and locked publication evidence. PostgreSQL uses a disposable private Unix socket. No public traffic, real accounts, production evidence, shared database, full application build or deployment is required.

The synthetic checks cover Enter, Space, immediate and held pointer clicks, simultaneous launches, swapped forms, a decoy tab, canceled and modified blanks, closure, navigation, revalidation, expiry, revocation and single End. They reject a leaked document header, an oversized Collect response, a selector from another mode and a cacheable Check. The delivery suite scans page data, assets, Flight, URLs, history, storage, cookies visible to scripts and observed logs for synthetic secrets.

Two transport limits appeared during verification.

- Dropping a committed Begin reply caused Chrome to repeat the POST on one run. The server denied the duplicate. The handler test counts JavaScript fetch calls separately. It requires one Begin call, one Cancel and no form. If Chrome sends a duplicate, the bytes must match and the handler must deny it.
- In one run the original form-first comparison missed `Sec-Fetch-User`. That strict path refused the render and left a named test tab open, which also failed the final cleanup assertion. All 24 reserved launches reached Check in that run. Preserve the [original activation rule](review-accessible-launch.md). Never retry a gesture or use the original path as a fallback.

### Reproduce

Use the [guarded archive procedure](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export in a temporary zsh script. Include `tests/dearbuild-ingress` in the archive alongside `tests/dearbuild-picker`. For staged input use `git archive "$(git write-tree)"`. If this checkout has no dependency link, read from `(pathlib.Path.home()/"Projects/Estio-release/node_modules").resolve(strict=True)` as the Python source `mods`. Retain the private Prisma package copies, both guarded generations and EXIT cleanup. Append the following inside that script.

```zsh
python3 - <<'PY'
from pathlib import Path
root = Path.cwd()
for p in ["node_modules/@prisma/client", "node_modules/.prisma/client", "legacy-client", "node_modules/prisma"]:
    assert (root/p).resolve(strict=True) == root/p
for p in ["review-handshake", "review-note-transport", "review-host-signals"]:
    f = root/("tests/dearbuild-picker/"+p+".browser.test.ts")
    assert f.resolve(strict=True) == f
    f.write_text(f.read_text().replace('channel: "chrome", args: [','channel: "chrome", args: ["--disable-gpu",'))
PY
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
echo '{"extends":"./tsconfig.json","include":["lib/build/review-handshake.ts","lib/build/review-reservation.ts","tests/dearbuild-ingress/delivery/*.ts","tests/dearbuild-ingress/delivery/*.tsx","tests/dearbuild-picker/review-handshake*.ts","tests/dearbuild-picker/review-note-transport*.ts*","tests/dearbuild-picker/review-host-signals*.ts*"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-ingress/delivery/{reserved.browser,delivery}.test.ts \
  tests/dearbuild-picker/{review-handshake,review-host-signals,review-note-transport}.browser.test.ts \
  lib/build/review-launch-http.db.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

Set `script` to the temporary script path. Run it from the task checkout under the local gate. The delivery suite builds only its disposable Next fixture.

```zsh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run build nice -n 18 zsh "${script:?missing guarded script}"
git diff --check
git diff --cached --check
```

## Combined browser verification

The combined run included the client from `afdc596d` and the [reserved note handler](reserved-note-http.md). The archive used the procedure above with the Review POST handler and the reserved note, note history, history API and document binding database suites added to strict TypeScript. Run those four suites with the existing launch handler and browser tests.

**236 tests passed with zero skips.** The browser completed a reserved session through End. The handler saved and recovered a note separately. This check did not save a comment through the reserved browser tab. The [Caddy fixture](review-runtime.md#combined-https-run) used an HTTP client and synthetic capture in a separate run.
