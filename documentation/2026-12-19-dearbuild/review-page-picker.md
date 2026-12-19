# DearBuild 3.2d · Review the saved sources in Library

**Local candidate only. Keep Review disabled.** The [Library receiver](../../app/(main)/_review/library.tsx) now connects the original document exchange to the picker. Production has no approved [private document source](../../app/(main)/_review/library-evidence.ts). It retains the existing session-only behavior after admission. The [page gate](review-page-entry.md) still lacks trusted ingress. The [POST route](../../app/api/build/review/route.ts) still supplies null evidence. Neither an ordinary visit nor a checked session can open the picker.

## Dependencies before activation

1. Establish [original request evidence](review-ingress.md) before normalization. Verify both serving ports, cache isolation, redirects, Next HTML, Flight, prefetch, restoration and the exact two-tab navigation. Inspect actual scripts, preloads and transfers for ordinary and denied requests.
2. Provide a private one-time delivery mechanism for the [original document](review-document-binding.md). Bind it to the authorized Estio tab, explicit Location, account, session, saved-source view and exact rendering publication. Keep the reference out of React props, markup, browser storage, addresses, logs and telemetry. Use the same private protocol for both Issue and Exchange. Never use the offline provider in production.
3. Implement `LibraryDocumentSource` inside the client boundary. Clear the reference synchronously on take. Dispose on lifetime abort. Supply a synchronous current comparison, bounded fresh asynchronous verification and a terminal revocation signal. Revoke on an observed mismatch, including during pending reads. Preserve the revision, build ID, fingerprint, slot and exact UTC publication time through microseconds.
4. Implement independent request-local [serving and live-view readers](review-document-http.md) for the private handler. Verify every write under the original authority. A browser match or session Check cannot authorize a note. Verify redaction, expiry, ticket recovery and rollback before opening the pilot.

## Receiver lifetime

The [Library main element](../../app/(main)/studio/_components/library-browse.tsx) identifies the unfiltered first page of saved sources. The receiver pins that ancestor and its existing application shell. The marker supplies view information only. An installed source that fails, returns null or lacks a valid reference ends the attempt. There is no protocol fallback.

The [receiver adapter](../../app/(main)/_review/library-notes.ts) passes the single reference directly to the [browser exchange](review-browser-document.md). After Exchange and the initial Check, it verifies the document and runs a fresh Check before and after the [lazy import](../../app/(main)/_review/library-picker.ts). Preparation has a 15-second deadline per attempt. Each document read has eight seconds. These local limits do not renew the session. A pending host check invalidates the attempt. Both hosts must match before a new verification can start.

The [picker](selection-transport.md) makes the application shell inert. Its controls and the Form editor use portals outside the shell. One transport keeps the capture and draft across [bounded pauses](review-revalidation.md). A successful recheck sends no note. Only **Try again** repeats an uncertain submission with the original event ID and bytes.

**Exit Review** closes a checked session during preparation. **Cancel review**, editor **Cancel**, **Escape** and **Done** use the same exit path when available. Exit calls End once. During a host pause the handshake closes locally without an End request. An unconfirmed server session can remain until expiry. Access loss removes the editor, marker and draft. Focus returns to the Library status. Ordinary actions work again.

## Offline verification

**319 tests passed with zero failures and zero skips.** This includes 39 page browser cases. Strict targeted TypeScript and Git whitespace checks passed. The staged code and test tree was `d5e9301f3af3eaacfa5ef49709da9fae02a3d26d` before this report. The run used Node 26.6.0, TypeScript 5.9.3, Chrome 159.0.8154.108, Prisma 6.19.2 and PostgreSQL 17.10.

The [page browser suite](../../tests/dearbuild-picker/review-page-entry.browser.test.ts) builds two split esbuild fixtures. One uses the production null source. Only the other substitutes the [synthetic one-time source](../../tests/dearbuild-picker/review-page-picker.test.fixture.ts). Both run the [actual React entry components](../../tests/dearbuild-picker/review-page-entry.test.fixture.tsx) in Strict Mode with real popups, Studio tenant context, Form, Library controls and both host hooks. Chrome runs offline with service workers blocked.

- Ordinary, copied, session-only and denied paths loaded no picker, editor or transport implementation. Channels, unavailable evidence, an invalid reference and a changed publication could not open the picker.
- At 1280 × 844, Enter selected the header control in an empty Library. The fixture independently checked the Issue commitment and the Exchange-only reference. A lost reply and overlapping tenant reads preserved the comment and goal. Only explicit retry sent the same bytes. Done sent one End.
- At 390 × 844, an emulated tap selected the header in a populated Library. A matching recheck restored editor focus and the draft. Cancel during another host pause sent no End. The underlying action counter stayed at zero during selection. Keyboard activation opened the ordinary Add source dialog after cleanup.
- A held picker import covered logout, view change, publication change, pause and exit. A held note covered loss of the opener, navigation, view change, revocation and a publication change. Late completions did not restore the editor or report a stale receipt. An unresponsive document reader stopped the paused editor after eight seconds.

The page fixture simulates Clerk, document delivery, publication, selected Next and Library dependencies, a shell container, focus events and HTTP responses. The separate [transport tests](review-note-transport.md) use the internal handler and disposable PostgreSQL. These checks do not prove signed-in Next delivery, production chunk isolation, physical touch, assistive technology or real publication changes. No full build, shared database, live service, activation or deployment ran.

## Reproduce

Run `python3 scripts/local-heavy-work.py status` first. Use the [guarded archive](combined-checks.md) through the legacy client export in one fresh zsh process. Keep both private generations, path checks and the EXIT trap. Run these commands inside that archive.

```zsh
echo '{"extends":"./tsconfig.json","include":["app/(main)/_review/library*.ts*","app/(main)/studio/_components/library-browse.tsx","tests/dearbuild-picker/review-page-*.ts*"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/{library-selection,library-pin,review-note-transport,review-host-signals,review-editor,review-handshake,review-page-entry}.browser.test.ts \
  lib/build/{review-page-entry.db,review-note,review-endpoint.db,review-note-transaction.db,review-grant.db,review-authority.db,review-host-gate.db,review-document-binding.db}.test.ts \
  lib/studio/library-search-policy.test.ts 'app/(main)/studio/_components/'{library-browse.test.tsx,library-auto-enrich.test.ts} | tee result.log
grep -q '^# skipped 0$' result.log
```
