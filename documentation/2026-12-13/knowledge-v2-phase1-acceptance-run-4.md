# Knowledge v2 Phase 1 production acceptance, run 4

Tracker row 1.9. Tested on 2026-12-13 UTC. The public version endpoint served build `XshxEFGFptIXWX6htfyP0` on release `59418892` (batch 8). The reader gate was on. Companion PID 24386 started at 10:48:50 UTC. The paired device reported paste protocol 2. CLI checks admitted Codex 0.177.3 and Claude 2.1.346.

The run used the new subject `Knowledge v2 acceptance test 4` (`5b843841-3d42-4ef0-90ef-3518309c1c7c`). It used Studio's scoped server commands with the same paired Location owner membership as run 3. Earlier test subjects stayed in place.

The checks cover persisted state and server commands. The signed-in home, citation and notification clicks, in-place Review rendering and keyboard shortcuts remain unverified. Step 10 is the owner's check.

## Result

**PASS for steps 1–9.** All nine jobs succeeded. Step 10 remains the owner check.

| Step | Result | Job ID | Production evidence |
| --- | --- | --- | --- |
| 1. Set up | PASS | `473ed456-92a0-48e4-b166-0386cdeda765` | Applied one outline with four topics. Replaying acceptance with the same and a new request ID preserved the outline. Two suggestions stayed new. Zero watches or Statements. |
| 2. Base paste | PASS | `f53a1847-414d-4b54-bbb3-a52a52765d70` | Ten Adds covered the ten fixture facts without duplicates. All ten had a headline, bullets and full text. Twelve exact quote anchors and 43 resolved citation references. One notice delivered. |
| 3. Identical paste | PASS | `8870d05e-b541-4668-b81d-1c73ea7896ef` | Same UTF-8 bytes. The checkpoint recorded Skip for identical wording. All ten heads stayed identical. Zero new changes, anchors or notices. |
| 4. Paraphrase | PASS | `7b1b846b-026d-42b1-ab99-cde645eb7003` | Ten Confirms attached ten new quote anchors. All ten Statement IDs and full text stayed the same. Their revision numbers advanced to 2 with the new evidence. Zero notices. |
| 5. Two new facts | PASS | `de0c7dbc-a700-421b-9232-7168038c0036` | Two separate Adds for Qwen3-TTS voices and Stable Audio 3 Small music and effects. One Confirm added evidence to the existing paid-API opt-in Statement. Four new anchors. All prior wording stayed the same. Twelve heads and one delivered notice. |
| 6. Correction, Undo and replay | PASS | `d304bf21-032f-48db-9665-be6b0d701902`, `8cb98c2c-4b67-4419-8f18-aa9e5b274636` | The memory Statement reached 16 GB at revision 3. Undo restored 8 GB at revision 4. Replay restored 16 GB at revision 5. All five revisions kept their evidence and one-model limit. Both jobs saved one Revise and one Confirm, with two new anchors and one delivered notice each. Twelve heads throughout. |
| 7. Conflict and unrelated fact | PASS | `212e2dad-42a9-4885-90b6-bb706befee89` | One pending Revise with reason `conflict` targeted the paid-API opt-in Statement. It saved Before, After and one valid review quote. The opt-in head stayed current. One Add saved the revision-history fact with one exact anchor. Thirteen heads and one delivered notice. |
| 8. Owner Skip | PASS | No job | The scoped command returned `dismissed` for the forum conflict. All thirteen heads stayed identical. The dismissed receipt retained its review quote. |
| 9. Ask first | PASS | `5519deb5-a0a7-4313-b5c0-17d672f1453e` | The subject setting read back as `ask`. The ordered-paste-sections fact produced one pending Add with reason `ask_first` and one valid review quote. Zero applied changes or new Statement anchors. Thirteen heads and one delivered notice. |
| 10. Mobile and dark mode | Owner check | No job | Signed-in mobile and dark mode remain for the owner. |

The base trace recorded three recoverable `secret_material` rejections and one `invalid_evidence` rejection during Add proposals. The agent recovered in the same execution and saved all ten Adds. No other tool errors or job retries appeared.

## Statements, history and citations

The subject ended with 13 approved Statements and 31 change records. The records contain 13 applied Adds, 13 Confirms, two applied Revises, one Undo, one dismissed conflict Revise and one pending Add. The fixture needed neither Merge nor Link. The identical paste saved a Skip checkpoint. The owner Skip dismissed the separate forum conflict.

The memory Statement `16455955-5daa-4c57-b818-197de1409934` kept both values and their evidence. The audited Undo record points to the first applied correction. The related correction record points back to its Undo.

All 59 stored Statement anchors matched their source unit hashes, exact UTF-8 byte ranges and stored evidence quotes. This count includes anchors copied into later revisions. All 131 bullet and full-text citation references resolved to verified anchors. Both Review quotes also matched their source ranges and unit hashes.

## Notifications

Six notices produced six in-app rows. Each stored link points to the test subject and its corresponding update. The base, new facts, correction, replay, forum and Ask-first jobs each delivered one notice. The identical and paraphrase jobs delivered zero. All six notices delivered by 10:59:51 UTC. The run did not encounter quiet-hour deferral, so those rows do not establish that the scheduled drain handled delivery.

## Timing, funding and scope

| Job | First claim (s) | Job duration (s) |
| --- | ---: | ---: |
| Setup | 1.260 | 30.431 |
| Base | 1.531 | 83.483 |
| Identical | 0.979 | 16.310 |
| Paraphrase | 1.769 | 44.125 |
| Two new facts | 0.191 | 52.598 |
| Correction | 2.103 | 41.705 |
| Correction replay | 2.950 | 48.660 |
| Forum conflict | 1.457 | 46.871 |
| Ask first | 0.718 | 35.246 |

First-claim latency was **1.457 s p50** and **2.611 s p95** across all nine jobs. For the eight paste jobs it was **1.494 s p50** and **2.654 s p95**. The measurement uses the queued and first started events with linear interpolation.

- **Paid calls: 0.** All nine routes used only the device Codex and Claude candidates. The test Location recorded zero Studio AI usage rows, reservations or cost during the run.
- **Cross-Location results: 0.** Four shared-reader probes returned `KA001`. The Statement view returned zero rows for the test subject outside its Location.
- **Success without coverage: 0.** Each successful paste job saved one checkpoint for its one stored unit. All eight stored unit hashes matched the submitted fixtures or test sentence.
