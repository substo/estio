# DearBuild 3.5d4 · Capture a comment and locate the original

**Offline only. Keep Review disabled.** The [browser journey](../../tests/dearbuild-ingress/delivery/capture-reopen.browser.test.ts) connects the [reserved picker](reserved-picker-journey.md), [Saved comments](locate-saved-view.md) and [saved placement receiver](locate-saved-pin.md) in one Chrome context. The production workspace has no Locate capability.

## What the journey checks

1. Open Saved comments with no observations. Launch a reserved Library Review from the same owner document. Select **Add source** with Enter. Enter a multiline comment and a goal. Save once. Use **Done** to end Review. Check the receipt, ticket removal, cookie removal and focus.
2. Open the only row in **Saved comments**. Check the exact original, including whitespace, and its goal. Open **Review filing** and type a reason without submitting it. Press Enter on **Locate in Library**.
3. Require a fresh authorized Library POST and two fresh owner detail reads. Check one selection on the owner port. Find one marker at the center of the header button. Rename the button and resize from 1280 × 844 to 390 × 844. Check the point again. Return to the draft and close the Library view with Escape.
4. Hold a successful owner response during another launch. Use Back and select the original again. Start a competing launch. Release the old response after the second tab shows the marker. Only the current tab may receive the selection.
5. Remove the target. Restore it after both views report reattachment. Close the views and reopen the same original. Locate must remain disabled. Repeat with a duplicate target in a fresh owner document. No step replaces the stored placement.
6. Omit the capability for an ordinary owner visit. Require the original to remain readable without Locate. Check an ordinary Library GET. Finally revoke project membership during an active Locate and trigger revalidation. Require owner denial and removal of the marker.

## Evidence boundary

The [owner fixture](../../tests/dearbuild-ingress/delivery/capture-reopen-owner.fixture.tsx) injects one real `savedPinSession` per enabled document. The [server fixture](../../tests/dearbuild-ingress/delivery/capture-reopen.fixture.ts) uses the real private Review handler, authorized render service, Product memory POST and filing review POST. One disposable PostgreSQL cluster uses a private Unix socket. A synthetic Product page and feature make the filing editor available. The only note comes from the browser Save.

The fixture supplies Clerk state, framework headers, the active Location, host signals, selected Studio dependencies, ingress and release evidence. It sets test-only flags in the test process. It fixes a keyboard selection, prose and one editor UUID before capture. The simulated capture reader uses their precomputed digest and the successful Exchange. After End, the fixture serves the read-only receiver and omits Note evidence. This choice of test bundle does not authorize the document.

The loopback TLS proxy has no upstream. The test checks requests, Review responses, window messages, the owner port, console text, Library markup and browser storage. These checks cover observed channels only. They cannot establish isolation against hostile same-origin code. A canceled or denied attempt can leave a ticket until expiry. The test excludes Caddy, public traffic, real sign-in, production bundles, physical devices, other browsers, deployment and [live release evidence](serving-review-evidence.md).

## Repeat locally

Run `python3 scripts/local-heavy-work.py status` first. Use the [guarded archive](../2026-12-19-dearbuild/combined-checks.md) and [saved pin procedure](locate-saved-pin.md#repeat-the-offline-checks). Run the temporary script under `python3 scripts/local-heavy-work.py run typecheck nice -n 18`. Archive the staged tree with both test directories. Use a clean environment and temporary home. Copy both Prisma packages privately. Check the exact sole generator, CLI, client generator, schema and output real paths before each validation and generation. Keep the cleanup trap and offline fetch blocker.

Run inside the archive with `set -e -o pipefail` and the PostgreSQL 17 tools specified by `DEARBUILD_TEST_PG_BIN`. The journey disables GPU acceleration. For the two existing owner suites, add the [offline Chrome flags](locate-saved-view.md#offline-verification) to `app/(main)/dearbuild/offline-browser.ts` in the archive only. Require zero skips.

```zsh
cat > focused.json <<'JSON'
{
  "extends": "./tsconfig.json",
  "include": [
    "app/(main)/_review/*.ts*", "app/(main)/dearbuild/locate-saved-comment*.ts*",
    "app/(main)/dearbuild/saved-comments*.ts*", "app/api/build/product-memory/route.ts",
    "app/api/build/review/route.ts", "app/api/build/review-note-association/route.ts",
    "lib/build/review-*.ts", "tests/dearbuild-ingress/delivery/*.ts*",
    "tests/dearbuild-picker/review-*.ts*", "tests/dearbuild-picker/library-reopen.*.ts*"
  ],
  "compilerOptions": { "strict": true, "incremental": false, "noEmit": true }
}
JSON
node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=150000 --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-ingress/delivery/capture-reopen.browser.test.ts \
  'app/(main)/dearbuild/'{locate-saved-comment,saved-comments}.browser.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

## Local results

The staged test tree was `0fe3cb5628a7c5d09d96c19fedd882528b2bf0c9` on `t3/saved-comment-locate-journey`, based on `6e1da60f`. **All 16 tests passed twice with zero skips.** Focused strict TypeScript and Git whitespace checks passed. Node 26.6.0 ran Chrome 159.0.8154.108 with PostgreSQL 17.10, Prisma 6.19.2 and TypeScript 5.9.3. Both private Prisma schemas retained the existing required-field `SetNull` warning.

- Six different authorized renders covered capture and five Locate attempts. The original owner saw the saved comment and goal. The filing reason and its focus survived the Library exit. Back returned focus to the row. Escape returned focus to Saved comments.
- The superseded tab received no placement. A missing or ambiguous target required reattachment after restoration and a fresh detail read. Membership revocation caused an owner denial and removed the current marker.
- The Locate checks detected no private comment, goal, draft or event ID in Library. One Note reached the handler. PostgreSQL retained exactly one unchanged original. The Product map and controls stayed unchanged. No filing, job, conversation, memory event, guidance record, routing attempt or receipt appeared.

The first run waited for the zero-size dialog wrapper to become visible. The test now checks the visible status inside the dialog and measures the marker against the button. No application change was necessary.
