# Knowledge 4.6 Library comparison on Companion 101

## Companion 100 baseline

At 07:10 UTC, the 19-minute Automatic run had saved 18 sections and covered 75 of 299 speech segments. It recorded 7 additions and 1 update. All 16 checked citations matched the corrected source. The run used 28 leases and had 10 overages. The first single segment succeeded at 54,427 tokens.

The run stopped at 07:00:03 UTC on segment index 75 in a populated destination. The final lease reported 115,673 input tokens, including 98,011 cached input tokens, and 1,006 output tokens. It ran one source read, one outline read, eight searches, twelve Statement reads, one proposal and one completion request. It had zero validation errors. The previous attempt at that position used 171,896 total tokens with seven searches and twenty full reads. A further attempt ran ten searches and nineteen reads.

The 40-minute Ask first run began in an empty destination. Its first eight sections used 307,045 tokens in total, with a maximum of 47,210 per lease and two or three searches per section. The coordinator supplied these observations. [Earlier run evidence](knowledge-v2-library-comparison-companion-100.md)

## Local implementation

The Mac opens the whole section with its exact text, native positions, timed comparison text and pending leads. The initial outline reads the destination root and coverage counts. The model can ask for relevant outline branches.

Searches keep device ranking and paging. The Mac omits repeated paths and evidence IDs from leads. It keeps every preview returned by the device at its original length. Identical searches within one batch share a result. Searches in later batches run again and return references for unchanged candidates.

Full reads use exact Statement revisions on demand. A repeat can refer to an exact revision already delivered in the same lease. If the device returns the same full text as an earlier preview, the result refers to that text and supplies the full revision metadata. A partial preview still requires the complete text. A newly observed revision invalidates the older target for local staging. The device verifies current targets, authorization and exact citations.

The comparison allows seven model tool calls. The Mac estimates cumulative input by charging the prompt, schemas and tool history on each round. The estimate uses one token per three serialized UTF-8 bytes, 6,000 units per round for native framing and 2,500 units for output. It reserves another round to stage coverage. A refused response blocks the section receipt. The estimate can stop a lease early. Native usage still controls final acceptance at the existing limit, with cached input counted once. Studio owns proposal acceptance and cursor advancement.

## Populated native replay

The fixtures use synthetic equipment and inventory Statements. They run the Codex JSONL parser and the private MCP socket with a scripted device endpoint. Each search supplies four ranked candidates, overlapping previews and paging metadata. The scripts check the full ranked list before reading selected Statements with complete text, authority, revision and evidence references. They also check time and position metadata, exact source quotes, changed heads, repeated reads and reasoned Skip.

| Searches and full-read requests | Companion 100 measured total | Companion 101 device searches and full reads | Model tool calls | Estimated input | Fixture output |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8 and 12, one speech segment and one proposal | 116,679 | 8 and 10 | 4 | 67,204 | 1,006 |
| 7 and 20, one speech segment and no change | 171,896 | 7 and 18 | 4 | 78,064 | 400 |
| 10 and 19, ten OCR slides and four proposals | Unavailable | 10 and 17 | 4 | 83,185 | 400 |

Each replay adds one identical query to exercise batch reuse. Two repeated full-read requests in each case reuse exact revisions. The test reconstructs every ranked candidate in order and compares it with the fixture. The dense OCR case cites text within one slide and keeps related speech as comparison context. The empty-destination replay also passes.

The input estimates include the final model round. The scripts select queries and proposals and inject usage receipts. Live recall, latency and token use remain unverified. [Replay fixtures](../../lib/studio/companion/knowledge-library-comparison.test.ts)

## Verification

All 104 focused tests passed. Strict TypeScript passed for the changed entries and the Git diff check passed. The native fixture accepts 96,000 reported tokens and refuses 96,001 after staging. A separate handler fixture hits the cumulative context limit and cannot stage coverage even with a small native usage receipt. Existing tests also cover missing usage, stale targets and same-section recovery. [Handler tests](../../lib/studio/companion/knowledge-agent.test.ts)

The candidate uses the existing device protocol and database transactions. Verification covers the local fixtures. The coordinator owns the full build and signed-in acceptance.
