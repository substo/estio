# DearBuild 4.5e4 · Compare a second import in Product

The [Chrome journey](../../app/(main)/dearbuild/behavior-comparison.browser.test.ts) opens **Import video** at 390 × 844. The [test reader](../../lib/build/behavior-comparison-journey.test.fixture.ts) pins `estio-pilot`, `synthetic-import-video`, revision 3 independently of the response. Product receives the projected database record. Another Studio record with the same name and revision has no comparison action.

## What the test measured

The [shared observation fixture](../../lib/build/library-import-observation.test.fixture.ts) runs the [Studio importer](../../lib/studio/library-import.ts) against disposable PostgreSQL. It adds a video, saves two lines of human notes, adds the same URL with another key and retries that key. Estio east and Substo south each kept one active source and the exact notes. Both returned the original ID. The retry left the checked fields unchanged. Versions were 1, 2, 3 and 3. The summary stub received three calls per Location. It gives no evidence about actual jobs.

Chrome displays the [comparison reader’s](../../lib/build/behavior-comparison.ts) results. The local citations identify importer blob `031553fa9b5b` and measurement fixture blob `f334b8f23d57`. The latter now contains the sequence shared with the [independent observation test](../../lib/build/library-import-observation.test.ts). Neither citation identifies a deployment. **Deployment and live behavior remain unknown.**

## What the samples specify

The [reviewed criteria](../../lib/build/behavior-comparison.test.fixture.ts) are synthetic. Each review pins both record IDs, revisions and exact texts. The test checks the accepted decision and its paired feedback through the current briefing. No outcome comes from interpreting prose.

| Read | Decision and original feedback | Result in Product |
| --- | --- | --- |
| Estio | `estio-duplicate` 4 and `estio-feedback` 1 | Reuse and retained notes match. Pending edit 5 stays out. |
| Substo | `substo-duplicate` 2 and `substo-feedback` 1 | Only the request for separate sources conflicts. **Review difference** lists that row. |
| Substo without the active source count | Same pair | The source row shows **Evidence incomplete**. The requested outcome, notes and retry remain visible. Review disappears. |
| Substo after replacement, using the old review | No current pair matches | All preferences are unavailable. The measurements remain visible. |
| Substo with the new review | `substo-duplicate` 4 and `substo-reconsidered` 1 | Reuse matches. Review stays hidden. |

Neither sample specifies retry behavior. Both Substo decisions leave notes unspecified. These cases display **No preference to compare**.

## Freshness and preservation

A delayed Substo conflict could not replace Estio. A second delayed conflict came from a closed dialog. It could not replace a fresh Substo result for the same feature and Product revision.

The simulated owner separately records new feedback, edits the Substo decision and supersedes revision 2. Only those three events enter the journal. Comparisons and inline review leave earlier history, Product records, membership, repository, paused queue, existing proposal, discussion, Studio rows and summary calls unchanged.

**Original finding at `96a8377d`.** The [dialog](../../app/(main)/dearbuild/behavior-comparison.tsx) could open details for decision 2 after the owner changed Substo’s rule. A manual refresh cleared the old result. The original test recorded a diagnostic and passed.

**Fixed in [4.5e5](behavior-review-refresh.md).** At `61844f94`, the test requires **Review difference** itself to check the latest rule. After replacement, the old citations disappear and the obsolete details stay closed. The displayed comparison still represents the last check. An idle dialog receives no continuous updates.

## Local verification

Use the [isolated observation recipe](library-import-observation.md#scope-and-reproduction) with base `aae950cd52a432491236a391761ec479c4b2d748`. Keep the gate, offline sandbox, empty home, private temporary Git index and [Prisma path checks](guidance-consent-storage.md#local-checks). Use only the default scratch client. Add the following paths to the private index.

```text
app/(main)/dearbuild/behavior-comparison.browser.test.ts
app/(main)/dearbuild/behavior-comparison.test.fixture.tsx
lib/build/behavior-comparison-journey.test.fixture.ts
lib/build/behavior-comparison.test.fixture.ts
lib/build/library-import-observation.test.fixture.ts
lib/build/library-import-observation.test.ts
documentation/2026-12-20-dearbuild/behavior-comparison-journey.md
```

Include `app`, `components`, `design/taste/form` and `tailwind.config.ts` in the archive alongside the observation inputs. Include all six TypeScript entries above and `lib/build/behavior-comparison-api.test.ts` in the strict check. Run the three `.test.ts` entries serially with local Chrome and PostgreSQL 17. Require zero skips. The measured journey has a 90-second limit.

All 23 tests passed with zero skips. Focused strict TypeScript and Git whitespace checks passed. The private tree was `02d0a2325e59db24fa16bad2227daea9e8b33285`. Only this evidence changed afterward.

The test simulates sign-in, Studio access, external metadata and summary scheduling. Chrome uses intercepted fixture assets and an in-process reader bridge. No serving application, live service, shared database, agent, provider, full build or deployment ran.
