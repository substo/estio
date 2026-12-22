# Reattach a saved Library pin

A saved observation describes the original review. Its comment, goal, selection, author and release stay unchanged. The owner can separately choose where **Locate in Library** should look now. The pilot starts disabled.

## Owner steps

1. Open a Studio Library comment in **Saved comments**. Select **Check placement**.
2. Check the original selection and the last checked placement. Open **Placement history** to see earlier choices.
3. Choose the header **Add source** button, the empty Library action or the search button. Select **Confirm placement**.
4. Select **Locate in Library** when a verified Library session is available. The new tab checks the control and reports the result.
5. To undo a correction, choose **Restore original selection**. Select **Confirm placement**. This adds a history entry.

The marker uses the center of the chosen control. The owner can choose the same control again after a layout change. A missing, hidden or ambiguous control still requires reattachment. A page or area returns to its original description after a restore. DearBuild cannot reconstruct the earlier screen.

If another session changes the placement, refresh before continuing. If the reply is lost, select **Retry same correction**. After leaving the dialog, reopen the comment and check the history before making another change.

## Scope and safeguards

- The [private handler](../../lib/build/review-pin.ts) uses the association POST with `x-dearbuild-routing: pin-v1`. It checks the signed-in pilot owner and original author. It accepts a saved event ID and a fixed control key or an explicit restore. It accepts no comment text, coordinates, markup or page URL.
- The [storage migration](../../prisma/migrations/20261222110000_dearbuild_pin_correction/migration.sql) requires an original comment and a continuous sequence of changes. Updates, deletion and truncation fail. Each write checks the previous revision under the project lock. Exact retries return the earlier receipt and current history. The project limit is 100 new entries in 24 hours. History loads 20 at a time.
- The [handoff](../../app/%28main%29/_review/saved-pin.ts) checks both the exact original selection and the placement revision during launch and revalidation. Only a Library placement crosses the message port. A change after the last check can remain visible until the next check. The owner can refresh explicitly.
- **Product → Filed comments** continues to describe the original. A pin correction cannot change a feature assignment, create a decision or send work.

## Release and recovery

Apply the migration through the canonical release workflow. The migration adds no grants. Verify the serving role can select and insert corrections. Keep the separate Review database login outside this write path. Check default privileges and verify backup recovery before enabling the pilot.

The lookup pilot requires the existing history and filing gates, a valid filing key and `DEARBUILD_OWNER_PIN_CORRECTIONS_ENABLED=1`. Only an eligible lookup response advertises `commentPins`. Locate still requires independent Review authorization. Enabling corrections alone cannot open a Library tab.

To stop corrections, turn the correction switch off. Keep the table and migration ledger. Older clients only know the original selection. Close Review before a rollback if displaying that original could mislead the reviewer. The [restore check](../../scripts/postgres/dearbuild-restore.sh) requires the table data entry whenever the migration has run.

## Local verification

The [phone test](../../app/%28main%29/dearbuild/correct-saved-pin.browser.test.ts) used the real handlers, simulated sign-in and private PostgreSQL. It checked the disabled gate, invalid targets, explicit confirmation, a lost reply, exact retry, a competing correction, restore, older pages, quota and revocation. A receipt remained recoverable after 100 changes.

The [Chrome handoff test](../../tests/dearbuild-capture/pin-correction.browser.test.ts) saved a legacy observation and reopened it in the lookup pilot with a separate Review database login. Removing the header button detached the pin. Refresh kept it detached. Explicit correction moved the marker to the empty Library action. A competing restore prevented another transfer. The browser test checked the port payload and private data boundaries. It simulated the public edge, account and release evidence.

The migration rehearsal passed on empty, populated, repeated and restored PostgreSQL 17.10 fixtures. A forced error rolled back the new table. Removing the archive entry stopped restore. The previous client could not read the new table. The existing Prisma SetNull warning remains.

Commit `598ccf1e2` passed 145 checks across 19 files with no skips. This focused run generated five isolated Prisma clients. It includes the earlier Locate and capture tests with corrections off. The strict TypeScript check covered 260 changed files and their imports, excluding the top-level instrumentation entry. Four backup tests and the Git whitespace check also passed. No production service or database participated.

Run the focused checks from a clean task checkout with the repository dependencies, Chrome and PostgreSQL 17 installed.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{correct-saved-pin,locate-saved-comment,saved-comments,saved-comments-pages,filing-owner-journey,owner-task-filing,routing-feedback,owner-lookup}.browser.test.ts \
  tests/dearbuild-capture/pin-correction.browser.test.ts \
  tests/dearbuild-ingress/delivery/{capture-reopen,saved-pin}.browser.test.ts \
  lib/build/{review-note-storage.db,reported-runtime.db,owner-lookup.db,review-note-association-api.db,review-note-history.db,review-history-api.db,review-note-association-storage.db,review-note}.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 18 node scripts/test-dearbuild-project-migration.cjs
node --test scripts/postgres/backup.test.mjs
```
