# Phase 6.4 subject quality report

Open **Quality report** in the subject's settings. A current Location owner or admin can request the last 30 days of shared-source records. The request returns aggregate counts. Editorial source counts use the signed-in member's active observations.

| Area | Denominator |
|---|---|
| Review | Distinct visible changes decided in the window, or pending changes created in the window. Human counts use Keep, Edit and Skip records. Undo rate follows automatic applications from the same window. Effects count change–Statement pairs. Citation rows and distinct Statements have their own totals. |
| Source coverage | Expected units in successful paste or source intake jobs from the window. Count saved checkpoints or processed part IDs. Changed source versions without reconstructable units are unknown. |
| Citation position | Recheck quote bytes and the unit hash where the original unit is readable. Include failed position checks and stored unverified positions in the evaluated denominator. Missing originals and quote-only records lack a position result. A byte match cannot establish claim support. |
| Recovery | Logical paste, source intake and outline comparison jobs created in the window. Lease receipts and job events measure attempts and recorded expiry. A watch job can check several facts. A completed check does not confirm a fact. |
| Usage and cost | Use each lease once. Sum cached input separately from total tokens. Report missing attempt and token records. Match a video's duration once to its eligible body and slides jobs. Only complete token records enter the rate. Charge totals use recorded settlements for subject synthesis. |
| Structure | Count recorded rename, move, merge and split, then report reversals of changes from the same window. Confirmed maintenance commands identify explicit approval. A matched maintenance history row identifies automatic structure changes. |

The report omits private or local-only inputs, erased records, binned pastes and restricted source bindings. A change with inaccessible carried evidence leaves the report cohort. Outline maintenance and paid synthesis aggregates require shared subject scope. The report covers the supported source cohorts. It does not estimate full Location usage or infer unknown charges from subscription limits.

## Disposable evidence

- The final-schema PostgreSQL 17 fixture with pgvector reproduced six jobs and six measured leases. It returned 2,406 input, including 30 cached, plus 600 output. Three automatic applications, two human decisions, one human reversal and one pending dispute yielded seven change records. The five effects cover one Statement. Nine citation rows passed exact position checks.
- The permission checks covered a member, a second admin, the wrong app, another Location, another subject and hidden evidence. Binning the original paste removed its carried citations. The separate video fixture restricted the source binding after processing. Both source jobs then left the report. Before restriction, its two jobs contributed 250 tokens and one 60-second duration. The paste control had no video denominator.
- The maintenance fixture checked outcomes, one expired lease, one job retried, unknown usage and the approved and automatic structure records. The validity fixture checked one queued recheck for one effective revision.
- The offline Orchard scorer tested missing, duplicated, incorrect and malformed replay answers. All 20 labeled ranges matched the exact bytes. All 20 one-byte-short ranges failed. These are fixture controls. No model was scored.
- Headless Chrome exercised the actual report dialog at 1280 × 800 and 390 × 720 using synthetic action responses. The populated, empty and retry states fit. Keyboard opening, initial focus, focus containment, target disclosure, Escape and focus return passed. Changed-module TypeScript and routing script syntax checks passed.

## Phase 6.5 limits

Claim support, semantic duplicate detection and release-state accuracy require independent replay answers. The report has no actual useful-change labels, unnecessary-change labels or complete provider-specific failure attribution. Direct authorization and replay assertions cover selected cases. They cannot establish production incident rates for disclosure, paid fallback or duplicate recovery writes.

Signed-in acceptance, real multi-day observation, the larger-outline acceptance check, the full routing run, the integration build and production rollback rehearsal remain open. The checkout remains active.

## Independent checks on 5f8b675b

I replayed the [120-paste collection](knowledge-v2-phase6-overlap.md) through the quality function in disposable PostgreSQL 17. The report counted 60 automatic additions, 60 automatic confirmations and 120 of 120 source units checked. All 180 citation positions verified. The first revisions each carry one citation and the second revisions each carry two. The 120 simulated receipts reported 48,120 input tokens including 600 cached, plus 12,000 output. The total was 60,120 tokens, unaffected by duplicate completions or repeated evidence. The dispute and video source checks passed on the same schema.

I also classified the Orchard replay inputs as the coordinating assistant. I used the source and previous Statement for duplicates, the source for release state, and the quote and claim for support. I computed UTF-8 positions from the supplied source and quote. I supplied no acceptance decisions. The scorer matched all 20 cases in each category. Removing one case and introducing one error per category yielded 18 correct, one wrong and one missing in each category. All 20 acceptance decisions stayed unknown in both runs.

This is a scorer and fixture check. It uses no production worker or provider. The operational rates for semantic accuracy and support among accepted claims remain unmeasured.
