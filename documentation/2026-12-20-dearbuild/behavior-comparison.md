# Phase 4.5e2 · Did the second import match the approved sample?

On 20 December 2026, the [local Studio test](../../lib/build/library-import-observation.test.ts) repeated the [4.5e1 sequence](library-import-observation.md). Both editions reused the original source and kept the exact notes. Only the Substo sample warrants an advisory review. These synthetic decisions set no Studio requirement. Deployment and live behavior remain unknown.

| Import video, revision 3 | Sample decision and paired feedback | New request for the same URL | Original notes | Retry with the same key |
| --- | --- | --- | --- | --- |
| Estio | Decision 4, feedback 1 | Agreement. One source as requested. | Agreement. Text retained. | Unspecified. Saved record unchanged. |
| Substo | Decision 2, feedback 1 | Conflict. The sample asks for two sources. The test found one. | Unspecified. Text retained. | Unspecified. Saved record unchanged. |

The retry returned the same record and left the selected database fields unchanged. The summary stub received another call. No queue or provider behavior follows from this result.

## Evidence boundary

The [reader](../../lib/build/behavior-comparison.ts) uses an existing administrator, the [owner checks](../../lib/build/owner-lookup.ts) and a [briefing snapshot](../../lib/build/subject-briefing.ts). It checks the original session, account and pilot membership again before returning results. It has no application caller, endpoint, storage or action.

The [fixture](../../lib/build/behavior-comparison.test.fixture.ts) supplies one explicit review per sample. It pins the project, feature, revision and edition. Both record IDs, revisions and exact texts must match the accepted decision and its original feedback. No prose selects an outcome. Pending edits, competing decisions, incomplete briefings and mismatched reviews cannot supply preferences.

The test supplies independent measurements from each run. It compares the count and returned identity, the original notes and the retry result separately. Conflicting counts and identities leave the source result unavailable. The test checks Git blob revisions of the importer and observation test before and after the runs. Those revisions identify the files only. The private test harness supplies provenance. No external evidence intake exists.

## Browser contract for 4.5e3

Import only [behavior-comparison-api.ts](../../lib/build/behavior-comparison-api.ts). Use `behaviorComparisonFor(edition, subjectRevision).safeParse(value)` for the current selection. Discard delayed results after a selection change. Clear previous results on denial, errors, null or invalid data. Keep the action hidden without a reader.

This example comes from the original Substo run. Its test citation identifies the measurement code at that revision. The [later browser journey](behavior-comparison-journey.md) moved the measurement into a shared fixture. Its test citation changed to `f334b8f23d57`. The importer stayed at `031553fa9b5b`.

```json
{
  "scenario": "library-video-import",
  "edition": "substo",
  "subjectRevision": 3,
  "deployment": "unknown",
  "liveBehavior": "unknown",
  "guidance": { "kind": "sample-decision", "decisionRevision": 2, "feedbackRevision": 1 },
  "test": { "kind": "local-studio-postgres", "sourceRevision": "031553fa9b5b", "testRevision": "ee8323075378" },
  "newRequest": {
    "source": { "preference": "separate", "observed": "reuse", "status": "conflict" },
    "notes": { "preference": "unspecified", "observed": "retained", "status": "unspecified" }
  },
  "sameKeyRetry": { "preference": "unspecified", "observed": "unchanged", "status": "unspecified" },
  "review": "advisory"
}
```

- Cite the edition, scenario, feature revision, sample decision revision and original feedback revision together. Cite the local PostgreSQL test with both short file revisions. These references apply only within this comparison.
- Show both sides of each row. A reviewed `unspecified` means the sample gives no preference. An `unavailable` side takes precedence in the status. Keep the other side visible.
- A null `guidance` withholds all preferences. A null `test` withholds all observations. A missing individual result leaves the other rows intact.
- Offer review only for `advisory`. At least one row must have a supported conflict. Review gives no authority to edit a decision or start work.

## Verification

The run used the [isolated recipe](library-import-observation.md#scope-and-reproduction) with base `2f75daf14803d578c3d7cc13bfc33c0a1ada23cb`. Use a private Git index. Add the two Library observation files, four `lib/build/behavior-comparison*.ts` files and this document. Include all six TypeScript files in the strict check. Run both `.test.ts` entries serially.

All 14 tests passed with zero skips. Strict TypeScript and Git whitespace checks passed. The checks covered incorrect scope, changed citations, stale revisions, incomplete and contradictory evidence, session revocation and the [browser contract](../../lib/build/behavior-comparison-api.test.ts). Build and Studio data stayed unchanged across the comparison.

The local gate protected the offline run. Prisma generation used private copies. PostgreSQL used a disposable Unix socket cluster. Sign-in, metadata and summary scheduling were simulated. No live access, browser journey, deployment or full build ran.
