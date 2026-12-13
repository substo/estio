# Knowledge v2 Phase 1 production acceptance

Run on 2026-12-13 UTC for tracker row 1.9. The production database reported the v2 reader gate on. The release checkout recorded build `_aS-GMXGVtrNtz6bSPgSw` at `f18b39df`. The active paired Mac reported `studio-companion-72`.

New subject: `Knowledge v2 acceptance test` (`7f1ecc07-c0e7-42b9-a53c-1575b693b77a`). The 308 existing Statement heads identified the Location. The active companion's owner membership supplied the same app and Clerk actor arguments that Studio sends. Writes used the SQL commands called by Studio and their normal membership and scope checks. No browser session was available for layout, keyboard, citation clicks, or link navigation.

## Diagnosis

Production pinned paste proposal version 1. The Mac completed the base section with zero proposal receipts and recorded that the proposal tool was unavailable. The companion trace shows source read, outline read, search, and completion, with no proposal call.

Local validation of the generated MCP tool list reproduced a schema defect. The discriminated union at `lib/studio/knowledge-agent/tools.ts:29` emits root `anyOf`. The export at line 134 serializes that schema as the tool's input schema, and `lib/studio/knowledge-agent/broker.ts:68` returns it in `tools/list`. The installed MCP SDK rejected `propose_paste_change` at `inputSchema.type`. It accepted all six other paste tools. The invalid schema explains the missing proposal tool. The run did not capture the CLI's internal tool registration result.

SQL accepts an empty receipt list with a skip reason and marks the section complete. The final job can therefore report success with zero proposals. See `prisma/migrations/20261219213000_knowledge_v2_paste_sections/migration.sql:220` and line 255.

Setup used `studio_create_knowledge_subject`, `studio_start_knowledge_setup`, and `studio_decide_knowledge_setup`. Each paste used the eight-argument `studio_queue_knowledge_intake` overload with the fixture bytes and the UI redaction helper. The local fixture validator passed four tests.

The released Knowledge settings page does not expose subject learning mode. Its sections include source discovery, reading levels, and review preferences. The source approval controls concern individual watches. See `app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/settings/page.tsx:38` and `settings/sources-view.tsx:139` in the same directory. The subject-level SQL command remains available in `prisma/migrations/20261219216000_knowledge_v2_autonomy_admission/migration.sql:88`.

The test owner was an active Location owner and the paired device's owner. The permission query found no decision-maker designation for this actor. A real conflict would require that separate permission for Skip, per the guard at `prisma/migrations/20261219216000_knowledge_v2_autonomy_admission/migration.sql:354`.

## Results

All counts below cover the new subject only. A timeout or missing prerequisite does not count as a pass.

| Step | Result | Production evidence |
| --- | --- | --- |
| 1. Set up and retry | Pass | Seven child topics. The same request and a fresh acceptance request each returned the applied outline. The stored outline hash and topic count stayed the same. Two source suggestions stayed new. Zero watches registered. |
| 2. Base | Fail | One section completed. Zero proposals, Statements, headlines, bullet lists, full texts, evidence rows, quote anchors, notices, or notifications. |
| 3. Identical paste | Fail | Zero adds or revisions and zero notifications met the count checks. The stored bytes matched the base. The agent skipped because the proposal tool was unavailable, so duplicate handling against saved Statements remains unverified. |
| 4. Paraphrase | Fail | Zero adds, revisions, or confirms. There were no existing Statement texts to compare. The first attempt retried and the second saved one section. |
| 5. Plus two | Fail | Zero adds. Neither the Qwen3-TTS voice fact nor the Stable Audio 3 Small fact had a Statement. |
| 6. Correction and Undo | Fail | Zero revisions. The subject had no 8 GB head, prior revision or evidence, and no applied change to undo. The post-Undo re-submit depended on that missing change. |
| 7. Conflict | Fail | Zero pending conflicts, zero F13 adds, and zero notifications. F8 was absent because the base paste saved no Statements. No notification link existed to verify. |
| 8. Skip | Fail | No pending change existed for the Skip command. F8 preservation could not be tested. No reviewer permission was granted. |
| 9. Ask first | Fail | The owner-scoped SQL setter saved `ask`, and the reader returned it. The paste completed with zero applied and zero pending changes. The test sentence was “Studio stores large Knowledge pastes in ordered sections and processes one section per lease.” |
| 10. Interruption and resume | Skipped | The Mac stayed online. The paraphrase retry started without intervention. There was no observed lease-expiry event or deliberate interruption. |

## Base fact mapping and citations

| Fact | Expected Statement subject | Actual Statement ID |
| --- | --- | --- |
| F1 | Estio edition and single Next.js codebase | None |
| F2 | Generic Substo edition | None |
| F3 | Location as a business with a team | None |
| F4 | CRM and Studio in each edition | None |
| F5 | CRM scope | None |
| F6 | Studio scope | None |
| F7 | Own Mac and existing subscriptions first | None |
| F8 | Paid API requires a person to enable it with their key | None |
| F9 | 8 GB Apple-silicon Mac and one model at a time | None |
| F10 | Video uses recorded footage | None |

All seven paste inputs matched their expected UTF-8 byte hashes. The base and identical paste hashes matched each other. Zero saved evidence rows existed to test quote text or byte ranges. Zero duplicate Statements were present. Semantic deduplication remains unverified because no fixture facts were saved.

Four shared-reader probes used the test subject ID with a different Location scope. All four refused the subject with `KA001`. The Statement view returned zero rows for the test subject in other Locations.

## Timing, funding and recovery

Times in seconds. First claim is the elapsed time between the SQL `queued` event and the first `started` event. Duration runs from job creation to its saved finish time.

| Run | First claim | Duration | Final job state | Search calls in companion trace |
| --- | ---: | ---: | --- | ---: |
| Setup | 15.682 | 45.287 | Succeeded | 6 |
| Base | 1.602 | 20.298 | Succeeded | 5 |
| Identical | 1.726 | 53.982 | Succeeded | 23 |
| Paraphrase | 1.821 | 133.614 | Succeeded on retry | 24 |
| Plus two | 2.431 | 67.406 | Succeeded | 17 |
| Correction | 1.284 | 24.129 | Succeeded | 12 |
| Conflict | 0.763 | 26.107 | Succeeded | 6 |
| Ask first | 2.579 | 20.341 | Succeeded | 3 |

- **C.1 claim latency.** First claims p50 1.774 s and p95 11.096 s across eight jobs. Including the retry, p50 1.821 s and p95 24.527 s across nine claims. Percentiles use linear interpolation.
- **C.1 heartbeat.** Observed `seen_at` gaps had p50 12.335 s and p95 30.236 s across 27 intervals. Sampling began after the base paste and used server timestamps. The job events do not record heartbeat request latency. The sampled gaps measure cadence and can miss pulses between samples. No before-change benchmark was taken.
- **C.4 blocked imports.** No Library import ran for this subject. The paraphrase paste recorded `retry_scheduled` with `knowledge_comparison_incomplete`. It restarted 30.424 s later and saved one section without intervention. The companion logged `lease_lost` as its fail response, while SQL recorded the retry and no lease expiry.
- **Funding.** All eight job route records listed only `device_codex` and `device_claude`. Setup recorded Codex as the provider. Completed pastes keep a section count in their job result. Their completion command validates that the provider was admitted for the lease. The Location recorded zero Studio AI usage rows, reservations, or cost during the test.
