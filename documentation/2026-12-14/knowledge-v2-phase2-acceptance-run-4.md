# Knowledge v2 Phase 2 production acceptance, run 4

14 December 2026. Focused retest for tracker 2.10. Production green served build `ZCchNivUe53KUEhCnEzDr` at `da9a59c1`. The migration ledger confirmed `20261219240000`. The paired owner device reported companion 77, applied setup 14, answer and synthesis contracts 2, and local E5 readiness.

The run used the existing synthetic Harbour Library test subject `e52c2ec4-b38f-4005-a127-cec81404955a` in the paired Substo owner Location. The checks used the Studio server commands behind the UI and scoped readbacks. See the [retest steps](knowledge-v2-phase2-evidence-precision.md#release-and-live-retest) and [run 3](knowledge-v2-phase2-acceptance-run-3.md).

## 1. Refresh summary

**Pass.** The normal Refresh summary command published generation 3 with grounding version 2. The input snapshot already had five current claim lines across Services and Buildings. No child refresh was needed. Publication used Services generation 2 and Buildings generation 1. The published input stamps matched the current inputs.

Each published bullet had exactly one Statement ID. Each ID resolved to the approved head in this subject at the revision below. The saved evidence resolver returned a supporting quote at a verified text position. Each quote matched its saved SHA-256 hash.

| Published claim | Statement ID and revision | Support and scope |
| --- | --- | --- |
| Each registered reader may borrow one lantern at a time | `dc16a109-3ac9-49d2-9cdd-ef40a154fc15` rev 1 | The owner decision sets this limit for registered readers. This is a direct subject Statement. |
| Readers can keep a borrowed lantern for 16 days | `35181c2a-8a25-43d4-941e-5c2745680055` rev 2 | The exact owner correction changes the Harbour Library lantern loan from twelve to sixteen days. Services inherits this line from Loans. |
| Readers may reserve the reading room for two hours | `cfcfff0d-351b-4456-afdd-0103637a8cb6` rev 1 | The original reservation sentence sets a two-hour limit for this room. Buildings inherits this line from Reading room. |
| The reading room closes at 6 PM | `481b7577-c4af-4a59-b594-324cdddf9a08` rev 1 | The original room notice says it closes at six in the evening. Buildings inherits this line from Reading room. |
| The volunteer newsletter has not confirmed the reported closing-time change with Harbour Library | `1836818d-48ed-43bc-8ef4-0a0eb5c8b6e4` rev 1 | The newsletter says it has not confirmed the change with the library. The claim concerns confirmation of the report. Buildings inherits this line from Reading room. |

All four inherited bullets matched their input lines exactly. The brief omitted the separate Loans Statement that lantern lending is available to every registered reader. The coverage of that separate fact remains untested. The brief did include the distinct one-lantern limit.

## 2. Discuss with AI

**Pass.** The fixture had no pending proposal at preflight. One synthetic paste in Loans used the existing Ask-first mode. It created a pending Add with receipt `a36f25ee-d5ea-2eab-ba09-51e3331b359b`.

- The question about which passage supports the proposed fact returned **Known** in both the saved answer and the reader response. The exact proposal quote was “At Harbour Library, each borrowed star chart comes in a violet folder.” The answer had zero accepted claims and no decision receipt.
- The question about approval returned **Uncertain** with the same quote in the proposal evidence. It returned zero accepted claims and no decision receipt. The approval set still contained the same six Statements, with identical revisions and evidence.
- The Add remained pending after both turns. It is available for signed-in review.

## 3. Reopen the saved evidence

**Pass.** The evidence resolver reopened the exact saved twelve-day address `/studio/knowledge/evidence/35181c2a-8a25-43d4-941e-5c2745680055/1/78ee7d5a-2e1b-4b07-a925-59536c3f09c0` from run 3. It retained the quote “At Harbour Library, a reader may keep a borrowed lantern for twelve days.” The scope, quote hash, capture time, fingerprint, byte range 0–73 and section ordinal 0 matched the earlier record. The resolver marked the revision as historical and the original as removed. It returned no original link. A scoped read also confirmed that the original was unavailable.

The same Statement’s revision 2 returned current evidence at `5e769a5f-3e1f-459f-9dae-d98b2a188b3c` with the exact sixteen-day correction. The test performed no deletion.


## Routing, spend and restoration

The run checked the ready paired-device route before each command under settings version 66. All four fixture jobs succeeded on that paired device. No retry was scheduled.

| Operation | Route evidence |
| --- | --- |
| Refresh summary | Actual `device_codex`. Saved model `native-default`. |
| Ask-first intake | Only admitted route `device_codex`. The completion stores the section count and omits the model. |
| Both Discuss turns | Completion provider `codex`. Both saved model `gpt-6.2-sol`. |

The Location recorded zero paid usage rows, reservations or cost during the test window. Production had zero privacy erasure installations and zero erasure requests before and after the checks.

After all fixture jobs settled, the guarded RESTORE ran once and exited 0. It saved the original Codex, Claude and ChatGPT subscription order at version 67. The subsequent CHECK exited 0 and returned `originalRestored: true`, zero active jobs, and a fresh companion with E5 ready. The effective Knowledge candidates were again Codex and Claude.

## Verification limits

The focused retest passed. Tracker 2.10 remains open for signed-in evidence and review checks, a second authorized Location, and device recovery. This run verified the server responses and saved results. It did not exercise the signed-in screens.
