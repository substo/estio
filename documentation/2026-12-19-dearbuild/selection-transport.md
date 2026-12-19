# DearBuild Library selection and private note delivery

Local candidate on `t3/library-review-transport` from `59759a9b81c478d4762f85c8e55e0cb520bffa88`. **Keep Review disabled.** Only the offline fixture connects the picker to the private transport. No application page mounts this integration. The [exported POST](review-note-http.md) still denies notes without independent server evidence.

## Interface for the Library page

1. Follow the [page entry](review-page-entry.md) and [original document requirements](review-document-binding.md). Keep the launcher and both host hooks alive. Require the exact Estio Library document, explicit Location, authenticated session, saved sources and verified publication. Load Review only inside that boundary. Recheck access after each wait.
2. Call [receiveLibraryReviewWithNotes](../../lib/build/review-handshake.ts) once. Use its ready callback to register abort cleanup immediately. Create one [transport](../../components/dearbuild/library-review-transport.ts) outside render with `createLibraryReviewTransport({ review, access, bindSave, readContext, isDocumentCurrent, checkDocument })`. Pass the original handshake arguments. Forward **each** suspension callback synchronously to `transport.suspensionChanged(value)`. Keep the transport stable until exit.
3. Supply a synchronous `readContext()` from the actual [LibraryBrowse](../../app/(main)/studio/_components/library-browse.tsx) branch. Return its current main element as `root`, the route template and the rendered view. Only `/studio/library` with `view: "sources"` at exactly `https://estio.co/studio/library` qualifies. Channels, Trends, query strings and fragments are outside this pilot.
4. Supply `isDocumentCurrent()` from independent, current evidence for the original document, publication and authorization. Return true only on an exact match. Supply `checkDocument()` to repeat that verification asynchronously after a pause. Bound each read and discard stale results. Neither the controls nor a successful session Check can authorize a write. The server must verify each note independently.
5. After fresh session and document verification, mount one [LibraryReviewSelection](../../components/dearbuild/library-review-selection.tsx) under Form. Pass `transport`, the stable `application` shell, `returnFocus`, `onSaved` and `onExit`. Keep the portal outside the shell. Keep a focusable return control inside it. The standalone `save` interface remains for isolated picker fixtures.
6. Keep the picker mounted during [matching pauses](review-revalidation.md), including while either host hook returns null. A pause blocks actions before React renders. Both hosts must match again. The transport then waits for a new session Check, the document check and a synchronous context check. Earlier completions cannot resume a later pause. Exit remains available.
7. Observe `transport.access` for terminal cleanup, including failed local checks. Stop the page owner on lost evidence. Unmount on exit and discard the transport. Call `review.end()` once on deliberate exit. Local cleanup cannot prove server deletion. Treat `onSaved` as a storage receipt only.

## Capture and recovery

The picker binds the original capture in a layout effect after selection. The [private adapter](review-note-transport.md) calls its live reader across waits. The reader checks the mounted capture, shell, route, saved-source view, current document and actual [placement](library-pin-resolution.md). It returns the identical capture or null. A removed target cannot return by itself. Explicit reattachment of an unsent draft creates a new binding and preserves both fields.

The [Form editor](../../components/dearbuild/library-review-editor.tsx) owns one frozen prepared note. A lost reply can follow a commit. Only **Try again** repeats a submission. It passes the same prepared object to the adapter for a new Check and send. A changed target blocks retry and reattachment of an uncertain submission. Reconcile it separately. Unmount and access loss invalidate the reader and cancel pending editor work.

## Offline evidence

**246 focused tests passed with zero failures and zero skips.** Strict targeted TypeScript and Git whitespace checks passed. The staged code and tests matched the tested archive at Git tree `67021f5e44e1ebbfec69d8cc9db53a209b95f73d` before this report. The run used Node 26.6.0, Chrome 159.0.8154.108, TypeScript 5.9.3, Prisma 6.19.2 and PostgreSQL 17.10.

The [browser tests](../../tests/dearbuild-picker/review-note-transport.browser.test.ts) use real Chrome tabs, host hooks, a trusted launch click, actual Library controls, selection, editor and private browser transport. The [fixture](../../tests/dearbuild-picker/selection-transport.test.fixture.tsx) instruments object identity without changing the note. Chrome runs offline with intercepted requests and blocked service workers.

- At 1280 × 844, the header selection reached real middleware and the internal handler with disposable PostgreSQL on a private Unix socket. The exported route refused the unverified note before reading it. A synthetic verifier enabled only the in-process handler.
- The fixture dropped a successful reply after commit. Both tabs held their Location reads for 1.5 seconds. Forced submissions sent nothing during the overlap, after one match or while document verification remained pending. Recovery sent no note automatically.
- Enter on **Try again** sent identical UTF-8 bytes with the same event ID. The receipt matched the original insertion time. One row retained the comment, goal, header placement and request digest. A second Library tab with another session could not recover it. Revocation blocked a new insert. No job or conversation appeared.
- At 390 × 844, explicit reattachment moved an unsent draft from the empty state to the header. The old reader stayed invalid. A same-turn submission during suspension failed. An earlier document match could not resume a second pause. Keyboard focus returned to the editor and then to Library on exit.
- Controlled responses covered late success during a pause, changed placement, changed view, navigation, document denial, access loss and unmount. Underlying Library action and navigation counters stayed at zero. Cleanup restored the shell and removed the fields and marker.

Clerk, Next request state, document and publication checks, focus events and selected Library dependencies were simulated. The fixture supplied missing Host and Fetch Metadata. This excludes real ingress, signed-in navigation, trusted delivery of document evidence, production bundle isolation, physical mobile focus and live release changes. No full build, shared database, worker, external service, push or deployment ran.

## Reproduce

Check `python3 scripts/local-heavy-work.py status` first. Use the first [guarded script](combined-checks.md) through the legacy client export in one fresh zsh process. Keep both private Prisma copies, generation guards and EXIT cleanup. Run the following in that archive. The local run used the staged Git tree and refreshed the tested component and fixture files from that tree.

```zsh
echo '{"extends":"./tsconfig.json","include":["middleware.ts","tests/dearbuild-picker/review-*.ts*","tests/dearbuild-picker/library-*.ts*","tests/dearbuild-picker/selection-*.ts*","lib/build/review-*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-review-http.ts","app/api/build/review/route.ts","components/dearbuild/library-*.ts*"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/{library-selection,library-pin,review-note-transport,review-host-signals,review-editor,review-handshake}.browser.test.ts \
  lib/build/{review-note,review-endpoint.db,review-note-transaction.db,review-note-storage.db,review-grant.db,review-authority.db}.test.ts \
  lib/studio/library-search-policy.test.ts 'app/(main)/studio/_components/'{library-browse.test.tsx,library-auto-enrich.test.ts} | tee result.log
grep -q '^# skipped 0$' result.log
```
