# Review routing advice in Saved comments

This is an optional owner pilot for existing Library comments with a filing history. It starts off. It needs no delivery service. It never grants permission to send a request, approve a decision or start a task.

## Owner steps

1. Open a comment in **Saved comments**. Select **Check delivery**.
2. Select **Routing feedback** to see earlier reports. Select **Preview routing** to check the recommendation.
3. Open **Routing feedback** after the preview. Choose an assessment. Select **Save feedback**.
4. To correct a report, select another assessment and use **Update feedback**. To withdraw it, choose **Withdraw my feedback**. The earlier entries stay in **Feedback history**.
5. If the reply is lost, select **Retry same feedback**. After leaving the page, reopen the history before entering another report.

A possible duplicate is an owner report. It does not confirm a second delivery. Use **Show delivery history** for recorded attempts and receipts. Check the filing number on each result. A later correction does not change earlier evidence.

## What the evidence means

- The browser submits the visible category of advice and the owner's assessment. The server independently checks the original author, filing revision, feature comparison and latest delivery evidence. Any change to that basis stops a new report.
- The [server observation](../../lib/build/routing-audit-observation.ts) records the last recommendation prepared in the same process, project, owner session, comment and filing revision. It stores a category and time for up to five minutes of use. The process retains at most 512 entries. It checks expiry on access. Another tab can replace the observation. It proves neither what the browser displayed nor the current availability of a discussion.
- The server saves both categories if available. A missing observation after restart, expiry or a request to another process leaves the server fields empty. The history still identifies what the owner reported. The report contains no discussion ID, purpose text, comment, goal, approval token, or session credential.
- The owner sees the latest 20 entries for the original comment. Only the newest report describes the owner's latest assessment. A withdrawal supersedes the earlier assessment. Delivery receipts and the filing journal remain authoritative for their separate purposes.

## Operator controls

Apply the [additive migration](../../prisma/migrations/20261222100000_dearbuild_routing_audit/migration.sql) through the canonical release workflow. The new table references an exact filing. Updates, deletion and truncation fail. Check the actual database roles and default privileges before activation. The migration contains no new grants.

The lookup pilot requires the existing owner history and filing settings, valid filing key and routing read access. The ordinary workspace requires its normal memory access and write authority. Both require `DEARBUILD_OWNER_ROUTING_READ_ENABLED=1` and the separate `DEARBUILD_OWNER_ROUTING_AUDIT_ENABLED=1`. Leave the routing write switch off for feedback alone. No record is created on preview, disclosure or selection.

The [private handler](../../lib/build/routing-audit.ts) uses the association POST with `x-dearbuild-routing: audit-v1`. It rechecks owner access inside the transaction. A project lock serializes corrections and the limit of 100 new reports per project in 24 hours. An exact retry returns the original receipt and current history even after a filing change. An identity collision, changed filing or competing report requires a refresh. The limit applies to corrections and withdrawals. It does not prevent reads or receipt recovery.

To close the pilot, remove the audit switch. Retain the table on rollback. Restore it with the original notes and filing journal. The [restore helper](../../scripts/postgres/dearbuild-restore.sh) checks both the archive and its contents list when the migration is in the ledger. It cannot establish the authenticity of the source archive.

## Local verification on 22 December

The implementation at `115cee60e` passed 191 routing, delivery and filing checks in 25 files. No tests skipped. Five private Prisma clients kept the shared client unchanged. The earlier phone run exposed a test fixture that counted middleware visits globally. The fixture now checks each request separately. Two simultaneous reports produced one success and one conflict.

The [phone journey](../../app/%28main%29/dearbuild/routing-feedback.browser.test.ts) used keyboard controls at 390 px, synthetic Clerk, real handlers and disposable PostgreSQL. It checked the default-off state, unchanged notes, empty delivery records, exact retry, withdrawal, correction, receipt recovery after a changed filing, the cap, history truncation and revocation. An attempted deletion failed.

The [lookup journey](../../app/%28main%29/dearbuild/owner-task-filing.browser.test.ts) saved a missed match while a separate Review plan was available. The feedback started no work. The original owner could still write a new request and submit it explicitly. A different owner, session, event or filing revision could not reuse the preview observation. At five minutes the observation expired. Both phone journeys and the three browser contract tests passed again after these assertions. These five checks overlap the earlier count.

The [migration rehearsal](../../scripts/test-dearbuild-project-migration.cjs) checked all 26 DearBuild migrations in order against PostgreSQL 17.10. The empty, populated, repeated and restored fixtures passed. The private restore retained the original, filing and report. Removing the feedback table data entry from the contents list stopped recovery. Both clients retain the existing Prisma SetNull warning. The four backup tests passed.

Run the following checks separately from the candidate checkout with PostgreSQL 17, Chrome and the repository dependencies available.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py lib/build/routing*.test.ts 'app/(main)/dearbuild/'{*routing*,*filing*,*filed*,delivery-history}.browser.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 18 node scripts/test-dearbuild-project-migration.cjs
node --test scripts/postgres/backup.test.mjs
```

This verification used local fixtures. It excluded live authentication, a production release, external messages, a real task and Mac service changes.

The focused strict TypeScript check passed on 252 changed files and their imports with a new private Prisma client. It excluded the root instrumentation entry. Git whitespace checks passed. The previous full application rehearsal preceded this migration.
