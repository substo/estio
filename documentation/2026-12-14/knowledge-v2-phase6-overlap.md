# Phase 6.5 overlapping imports on 95535f09

I restored the synthetic Phase 5 routing database to a disposable PG17 socket. I applied migrations through 20261219263000. The test used the owner, opted-in device and subject from [the maintenance fixture](../../studio/tests/knowledge-phase6-maintenance-assertions.sql). No provider ran. The transaction rolled back.

I created 60 sibling sectors in Orchard permits. For each sector I used [the leased paste fixture](../../studio/tests/knowledge-phase6-paste-fixture.sql) twice. One notice gave a permit price of six credits. An independent source gave the same price with different wording. I supplied Add and Confirm explicitly. The helper submitted each completion twice.

The 120 submissions produced 60 Statements at revision 2. Each had two citations. The final revisions had 120 verified anchors with distinct paste version IDs. Paste evidence uses the paste version key. My first assertion counted excerpt IDs and failed. The corrected test above checks the actual anchors. These results test storage and replay. They do not measure model recognition of duplicates or several days of actual usage.

## Maintenance failure

I examined the comparison context and counted scheduled outline candidates before starting any jobs.

| Children plus subject | Nodes returned | Facts returned | Candidates |
|---|---:|---:|---:|
| 39 plus 1 | 40 | 39 | 1 |
| 40 plus 1 | No context | No context | 0 |
| 60 plus 1 | No context | No context | 0 |

At 60 children the owner's manual start also returned `insufficient_context`. The [context query](../../prisma/migrations/20261219263000_knowledge_v2_subject_maintenance/migration.sql) requires the full outline to fit in 40 nodes.

Keep each comparison bounded. Let larger subjects advance through relevant sections without losing the root or parent relationships. Show partial coverage. Protect pins, unsampled material, permissions and saved revisions. Test retry, review and unchanged work. Avoid repeating subscription calls for an unchanged section.
