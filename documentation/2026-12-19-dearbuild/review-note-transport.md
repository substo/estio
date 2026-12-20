# DearBuild 3.4b2b2 — Send a Library note from its verified tab

Local candidate on `t3/private-review-note-delivery`, based on `8225d7670fe6b22d14479f8f86940565874b3702`. Review stays disabled. Only the [offline fixture](../../tests/dearbuild-picker/review-note-transport.test.fixture.tsx) opts in. The [Next route](../../app/api/build/review/route.ts) still denies notes without independent server proof.

## Connect the editor

1. Follow the [page gate and two-tab handshake](review-handshake.md). Keep the launcher unchanged. The ordinary `receiveLibraryReview` callback still receives only the frozen Check and End interface and an abort signal.
2. In the eligible Library document, choose [`receiveLibraryReviewWithNotes(host, ready, suspensionChanged)`](../../lib/build/review-handshake.ts) once instead. Its callback is `ready(review, access, bindSave)`. Keep these values in that document. Register access cleanup immediately. Check the session and serving release again after loading the picker.
3. For each new [editor](review-editor.md), pass its original capture, the session's `access` signal and `save = bindSave(capture, current)`. Bind once while active. Keep the same adapter across renders and matching pauses. The synchronous `current()` must return the identical capture only while the original saved-source view, publication and selection remain valid. Follow the [selection rules](review-note.md). Withdraw an uncertain capture permanently. Pass null to the editor on withdrawal. Never move an uncertain write to a replacement capture.
4. Disable actions on the [suspension callback](review-revalidation.md). Keep the editor mounted and preserve the draft. Keep explicit exit available. Resume only after both hosts match and fresh checks succeed. Never call Save on resume. Call `review.end()` on deliberate Review exit. Discard local state on abort. Cancel pending editor work on unmount.
5. Let the editor call Save only on submission or **Try again**. It owns the frozen prepared pair. The adapter weakly identifies that same object for retries. It permits one outstanding attempt and closes on success or observed capture loss. A new editor needs a new binding.

Each attempt validates the original normalized selection, event ID and exact preparation format within 65,536 UTF-8 bytes. It runs a fresh Check and sends the untouched string through the [private POST](review-note-http.md). The [transaction](review-note-transaction.md) still checks authority and document evidence independently. The editor receives no proof, launch selector or session secret.

The adapter checks the caller, session, generation and capture across waits. It reads at most 256 bytes into its receipt buffer and cancels an oversized stream. It requires a direct private, no-store JSON 200 with the exact handler serialization, matching event and canonical UTC millisecond timestamp. Even alternate JSON formatting leaves the outcome unconfirmed. Browsers hide Set-Cookie from script. The server must enforce the cookie policy.

A failed Check ends access unless the caller canceled it. Note responses with HTTP 401, 403 or 404 also end access. An interrupted write or unusable receipt can follow a commit. An earlier generation cannot deliver a successful result after a pause. Cancellation cannot undo committed work. There is no automatic retry, persisted draft or recovery after session loss.

## Offline evidence

**199 tests passed with zero failures and zero skips**, including 13 transport cases. Strict targeted TypeScript and Git whitespace checks passed. The staged code and tests had Git tree `2a51fa35e6d1626ddbbe7d2c79290f2192845bfc` before this report. The run used Node 26.6.0, Chrome 159.0.8154.108, TypeScript 5.9.3, Prisma 6.19.2 and PostgreSQL 17.10.

The [Chrome tests](../../tests/dearbuild-picker/review-note-transport.browser.test.ts) exercise real host hooks, a trusted launch click, separate documents and the actual editor. Chrome runs offline with intercepted requests and blocked service workers. The tests use simulated Clerk, synthetic focus events and a fixed Library header capture.

- The [lost response rehearsal](phase-3.md#lost-response-after-save) used real middleware, the internal handler and disposable PostgreSQL on a private Unix socket. The exported route denied the note before reading it. Only the internal test call received synthetic document and publication evidence.
- Chrome lost a successful response after commit. Overlapping Location reads stayed pending for 1.5 seconds. An explicit attempt during both reads and another after only the opener matched sent no request. Recovery sent nothing on its own. Enter on **Try again** ran a fresh Check and sent identical bytes. The event, timestamp, multiline text, emoji, spaces, goal, placement and digest matched. One note remained. No job or discussion appeared.
- The test substituted the original bytes into a different verified tab's intercepted request. The server refused recovery. Revocation after another tab's fresh Check prevented its insert. Chrome supplied Origin, Referer and cookies. The adapter supplied missing Host and Fetch Metadata. Next request state was simulated.
- Controlled responses exercised malformed and oversized receipts, stale Check and note completions, denial while paused, target withdrawal, cancellation, logout and exit.

## Reproduce

Check `python3 scripts/local-heavy-work.py status` first. Use the first [guarded script](combined-checks.md) through the legacy client export in one fresh zsh process. The run used `git archive "$(git write-tree)"` for the staged code and tests. Use HEAD for the commit. Keep the private package copies, both generation guards and EXIT cleanup. Run these commands inside that archive.

```zsh
echo '{"extends":"./tsconfig.json","include":["middleware.ts","tests/dearbuild-picker/review-*.ts*","lib/build/review-*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-review-http.ts","app/api/build/review/route.ts","components/dearbuild/library-review-editor.tsx"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/review-{note-transport,handshake,host-signals,editor}.browser.test.ts \
  lib/build/{review-note,review-endpoint.db,review-note-transaction.db,review-note-storage.db,review-grant.db,review-authority.db}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

The tests exclude runtime page wiring, real selection, production document and release proof, physical focus transfer, live sign-in, full Next dispatch and proxy behavior. These remain prerequisites for activation. No shared database, external service, worker, full build, release or deployment was used.
