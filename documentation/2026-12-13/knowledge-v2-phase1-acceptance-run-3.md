# Knowledge v2 Phase 1 production acceptance, run 3

Tracker row 1.9. Tested on 2026-12-13 UTC. The public version endpoint served build `hZc3BLATO9emHTKlBPnjX` on release `24667f12` (batch 7). The reader gate was on. Companion PID 34711 started at 07:40 UTC. The paired device reported `studio-companion-74` and paste protocol 2. Its CLI checks admitted Codex 0.177.3 and Claude 2.1.346.

The run used the new subject `Knowledge v2 acceptance test 3` (`2d95067d-81e2-491d-9fe4-6a830e06712a`). It used Studio's scoped SQL commands with the same paired Location owner membership as run 2. All production writes concerned this subject. Run 1 and run 2 subjects stayed in place.

The browser redirected to sign-in. The database checks cover saved Statements, evidence, coverage, pending changes and notification targets. Signed-in rendering, citation and notification clicks, keyboard controls, mobile and dark mode could not be verified.

## Result

**FAIL.** The eight jobs succeeded. The saved results did not meet the fixture criteria for separate Statements, paraphrase confirmation, automatic correction and conflict review.

| Step | Result | Job ID | Production evidence |
| --- | --- | --- | --- |
| 1. Set up | PASS | `06472375-9cb8-4864-a040-331478eae889` | Applied one outline with 10 child topics. Replaying acceptance with the same and a new request ID preserved the outline. Two source suggestions stayed new. Zero watches or Statements. |
| 2. Base paste | FAIL | `4456ae50-3aca-45cd-9714-fb9d8a8aef9f` | Six Adds covered all ten facts. The agent grouped independently changeable facts. All six Statements had a headline, bullets and full text. All 11 quote anchors matched. One notice queued. Zero delivered. |
| 3. Identical paste | PASS | `9114d420-daab-462a-92bf-d5033290b8c6` | Identical UTF-8 bytes. The agent searched, read all six Statements and recorded Skip. Zero new Statements, changes, citations or notices. All six heads stayed identical. |
| 4. Paraphrase | FAIL | `3024a42d-e9e8-4975-818a-7632fca157e2` | The agent read all six Statements and recorded Skip because it judged the paste to add no distinct support. The fixture requires Confirm. Zero confirmations, citations or notices. Wording and revisions stayed identical. |
| 5. Two new facts | FAIL | `46043f0d-4670-413f-9eb9-68e8acdf01de` | One Add combined Qwen3-TTS voices and Stable Audio 3 Small music and effects in a single Statement. Both new facts were accurate. Two anchored citations. The six old heads stayed identical. Seven heads total. |
| 6. Correction, Undo and replay | FAIL | `9bff3a0e-782d-4555-b167-2adfbaaa716b` | One pending Revise with reason `conflict`. Both review citations matched their byte ranges. The 8 GB head stayed at revision 1 with its two anchors. No new head, saved revision or new Statement anchor. Undo and the post-Undo replay had no applied change to act on. |
| 7. Conflict and unrelated fact | FAIL | `bf6ff747-7e82-47a6-9075-2f1c4ef10267` | One Add saved the revision-history fact with one verified citation. Eight heads total. The paid-API Statement stayed identical. The trace shows no Revise call for the forum claim. The job added zero pending conflicts. |
| 8. Skip | FAIL | No job | The required paid-API conflict was absent. The driver selected the only pending conflict, which was the unrelated RAM correction. The command refused it with SQLSTATE `42501`. The paired owner had no decision-maker designation. No state changed. The keyboard and in-place review checks were blocked at sign-in. |
| 9. Ask first | PASS | `595d2cec-5744-4bea-b1b8-2c700c40698c` | The scoped setter and reader agreed on `ask`. A new fact about ordered paste sections produced one pending Add with reason `ask_first` and one matching review citation. Zero applied changes or new Statement anchors. Eight heads remained. |
| 10. Mobile and dark mode | FAIL (blocked) | No job | Preview redirected to sign-in. Signed-in mobile and dark mode were unverified. Zero production changes. |

The base trace recorded five recoverable `stale_revision` tool errors and one `secret_material` rejection. The trace retained error codes only. The six accepted proposals and section checkpoint saved successfully. The earlier CLI parser failure did not recur. No job needed a retry.

## Notifications

The base, two-new-facts, correction, forum and Ask-first jobs each queued one notice. Quiet hours deferred those notices until 08:00 UTC. At 08:06 UTC, all five were due and undelivered, with zero corresponding in-app notification rows. Delivery and the notification link could not be verified. The delivery failure reason remains unconfirmed. The identical and paraphrase jobs queued no notices.

## Statement coverage and citation checks

| Fixture facts | Saved Statement ID |
| --- | --- |
| F1 and F2, Estio and Substo editions | `5c40097c-4b72-417d-927e-98e335188bbe` |
| F3, Location | `8f3c649d-7cff-48b2-967c-97cbd11af288` |
| F4 and F5, both editions include CRM and its scope | `2ede8b80-1282-4c37-bc3d-a32658d93490` |
| F4 and F6, both editions include Studio and its scope | `8c06d3d2-928c-4407-a895-927d016b56dd` |
| F7 and F8, customer resources first and paid API opt-in | `5857a426-b963-4173-99b1-f102f0d282c9` |
| F9 and F10, memory and model limits, and filmed video | `861de328-5dd1-4951-8adf-2d9ccd750a6e` |

The run ended with eight approved Statements covering the 13 fixture facts. The memory head retained the original 8 GB value. No duplicate Statement or repeated Add occurred. There were ten changes total, with eight applied Adds, one pending Revise and one pending Add. Zero Confirms, Links, Merges, dismissals or Undo changes saved.

All 14 saved Statement anchors matched the exact UTF-8 byte ranges and stored evidence quotes. All 48 bullet and full-text citation references resolved to these verified anchors. All three pending review citations matched their source ranges and unit hashes. The seven stored paste hashes matched the submitted inputs. The identical and paraphrase jobs each saved a checkpoint with an explicit Skip reason.

## Timing, funding and scope

| Job | First claim (s) | Job duration (s) |
| --- | ---: | ---: |
| Setup | 0.542 | 27.517 |
| Base | 1.549 | 66.820 |
| Identical | 0.339 | 28.186 |
| Paraphrase | 1.775 | 30.838 |
| Two new facts | 0.691 | 42.473 |
| Correction | 0.196 | 45.096 |
| Conflict | 1.396 | 41.029 |
| Ask first | 0.210 | 35.196 |

First-claim latency was **0.616 s p50** and **1.696 s p95** across all eight jobs. For the seven paste jobs it was **0.691 s p50** and **1.707 s p95**. The measurement uses the queued and first started events and linear interpolation.

- **Paid calls: 0.** All eight job routes contained only `device_codex` and `device_claude`. The Location recorded zero Studio AI usage rows, reservations or cost during the test.
- **Cross-Location results: 0.** Four shared-reader probes returned `KA001`. The Statement view returned zero rows for the subject outside the test Location.
- **Success without coverage: 0.** All seven successful paste jobs saved one section for their one stored unit. This verifies section coverage. Step 4 still failed the required operation check.
