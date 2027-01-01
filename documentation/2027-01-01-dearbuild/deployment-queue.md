# DearBuild release queue checks · 1 January 2027

## Decision

Use one ordered queue on the Mac. The standing keeper processes one approved revision through
acceptance. Work shows both editions together. The server cannot initiate a release from this display.
See the [procedure](../release-queue.md) and [release acceptance criteria](../release-workflow.md).
Neither edition returned a confirmed project rule about this queue.

The alternatives were a chat inbox without a durable position and a second deployment worker.
The former loses order and recovery evidence. The latter duplicates the keeper's authority and checks.
The private Build worker can still verify historical deployment receipts. It refuses to dispatch new
direct deployments. A canonical-only approval never authorizes a different task head.

## Local checks

- Six tests in `scripts/test_dearbuild_ship_queue.py` passed. Sixteen simultaneous submissions for four
  revisions reserved one wake. Eight claims admitted one keeper. A concurrent finish and enqueue left one wake.
  The tests cover owner binding, changed refs, stale acknowledgments, held releases, separate retry approval
  and independent requester replies.
- The focused Node run passed 48 of 49 checks on its first pass. A pre-existing Work heartbeat also
  uses the list action. The release test now distinguishes its check-v1 header from a publication read.
  The revised test verifies the ship prompt, a single publication check, no extra task and rollback.
  That test and the final queue test both passed on rerun. All 49 distinct checks passed with no skips.
- `app/(main)/dearbuild/deployments.browser.test.ts` used disposable PostgreSQL, a private SQLite fixture,
  the relay handler and the Work UI. It checked missing reports, denied credentials, stale order,
  a malformed report, 390 px layout and a fresh desktop session. The scoped strict TypeScript check passed.
- The Mac bundle was prepared from the installed revision 09d09f2d2 with only the deployment header
  changes. The previous bundle matched after normalizing the dependency path. Seven simulated switch
  scenarios passed, including a busy queue and restart failure.

## Acceptance still required

Confirm the actual canonical revision, build and post-drain checks. Switch the existing relay only
after the idle preflight. Compare Work against the local queue after a fresh owner visit.
These local checks do not establish production acceptance or the [live comment check](owner-feedback.md).
