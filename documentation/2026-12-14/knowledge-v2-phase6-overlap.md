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

## Replay after 30f57d82

I restored the same disposable database and applied the nine Phase 6 migrations through 20261219265000. The same 120 submissions and duplicate completions passed. The scheduler returned one candidate at 40, 41 and 61 nodes. The first comparison included all 40 nodes for the smaller outline. It included 32 siblings and their root at 41 and 61 nodes. The 61-node subject accepted a manual start. The quality report still returned 60 adds, 60 confirmations, 120 of 120 units, 180 verified citation positions and 60,120 simulated tokens.

I also reran the [78-node regression](../../studio/tests/knowledge-phase6-maintenance-sections-assertions.sql) on this schema. Each comparison included the subject root and every parent of every returned node. The three eligible sections settled, including the depth-eight path. The next manual run returned unchanged. Changing one pin made just one section due again. Both transactions rolled back.
