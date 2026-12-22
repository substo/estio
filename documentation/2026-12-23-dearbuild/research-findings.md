# Watched-source findings · 4.6

## What the owner sees

Open **Work → Recent results**. Expand the question to see the edition, finding, uncertainty and cited files. The server supplies the repository address, observed commit, release revision, build and both dates. A file citation identifies what the model reported. It does not prove that the file supports the answer or that a behavior is live.

Work filters by the question's edition before applying the recent-results limit, including on shared pages. A completed attempt with no usable answer shows **Finding unavailable** when the saved source is available. Old attempts without saved scope have no new citations. Closed attempts stay in history. Reading a result starts no work.

## Execution and recovery

The normal Build operator can authorize one question through the existing daily review settings. Lookup-only mode cannot grant or run research. The owner must have a confirmed link between the feature and page, an approved watched GitHub source and a matching release. The observation can be at most 36 hours old. Existing pause, daily budget, model and capacity checks apply.

The server saves the question and citations with the research approval. It rechecks the grant and evidence on the worker lease. The CLI uses a read-only sandbox and a dedicated prompt. The source and response are untrusted. The server accepts one bounded finding with a statement of uncertainty and up to five distinct paths from the approved scope. It requires a stopped, completed attempt with clean file evidence. Worker proposals and page drafts cannot proceed to review or automatic approval.

Close failed research without restarting it. For an expired lease, first check that the Mac worker stopped. Choose **Close stopped research** and confirm. The server records the stop and keeps the original approval for history. A regular task retry would clear that approval, so the server refuses it.

## Compatibility

Drain active research before a change of version. Upgrade the web handler first. The worker must receive `readonly-v1` on its poll and request that protocol on claim. Only the CLI executor with review enabled can request it. Other workers can still take ordinary work. The T3 chat relay is separate. Work requests findings with `x-dearbuild-findings: v1`. Earlier clients keep their response shape.

This local change adds no migration, live permission or model request. The operator and owner views were tested separately. The test switched to lookup-only mode for the owner reads.

## Reproduction

On the previous implementation at `e4b24c284`, a synthetic research report created a third job when only two should have existed. The regression test submits the same proposal, a page draft and a forged finding. The candidate preserves the original page and job count. The tests use isolated PostgreSQL, offline Chrome, simulated authentication and a simulated CLI result.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  lib/build/{watch-research.db,worker-storage,worker-diagnostics,watch-receipts.db,daily-scope.db,worker-leases.db,owner-panels.db,owner-panels-api,watch,workspace-view,workspace-scope.db}.test.ts \
  'app/(main)/dearbuild/'{owner-panels,watch-research}.browser.test.ts
```

All 83 checks passed across 13 test files with no skips. Focused strict TypeScript passed on the 16 changed source and test files and their imports. The existing Prisma `SetNull` warning remains. No full build or production test ran.
