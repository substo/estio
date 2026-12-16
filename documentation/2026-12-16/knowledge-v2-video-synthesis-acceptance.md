# Library synthesis acceptance

## What counts as a useful result

The [reader plan](knowledge-v2-video-synthesis-plan.md) connects five actions. Extract the source once. Synthesize across its parts. Present the main idea and supporting evidence. Reuse an idea in Studio. Remember the material only when the user chooses the destination.

### Independent scenarios

Use disposable material and fake providers for contract checks. For an authorized live semantic check, score the actual saved output separately. A scripted model response cannot establish model quality.

| Source | What must survive | What would fail |
| --- | --- | --- |
| A gardener explains a watering rule, interrupts for a sponsor, then demonstrates a different schedule after rain | Link the earlier principle and later adjustment. Preserve the rain exception and link both source passages. | Treat the sponsor as an obligatory tool, or report separate tips without the exception. |
| Two speakers read one passage in different ways. A later question narrows only the second interpretation. | Attribute both readings and attach the qualification to the correct speaker. | A single agreed conclusion, a ranked list of speakers or instructions to follow. |
| An interview gives three independent reasons for a decision | Connect the reasons to the decision. Retain uncertainty about the outcome. | A mandatory three-step procedure or an invented outcome. |
| A repeated example appears in speech and on a slide | Explain it once. Keep both useful references available. | Repeating the example as another principle or attaching the wrong quote. |
| An incomplete reading contains no supported points | State the actual coverage. Show how to resume if the stopped part can be recovered. | A completed synthesis, invented ideas or an automatic paid retry. |

### Creation and shared Knowledge

1. Choose one proposed angle. Change the tool and audience. Open the source creation workspace without sending a message. Preserve an existing draft and My notes.
2. Check the actual command sent after the user's confirmation. The staged brief accepts 4,000 characters in `lib/studio/creation-policy.ts`. The Assistant message accepts 2,000 in `lib/studio/agent-policy.ts`. Check the limit on the actual path. Preserve the source identity, goal, selected concept, relevant conditions and the creative change. A visible edit request is safer than silent truncation.
3. Inspect the next model input and the saved draft after refresh. Exclude unrelated ideas, sponsor copy, private notes and rejected changes. Cite actual source observations. A proposed story, tool substitution or test is not a source claim.
4. Save an idea for later. Return to the source. Confirm the saved idea can be found again. Check that the Knowledge destination count has not changed.
5. Check the destination confirmation separately. The existing video picker authorizes comparison of the saved transcript and slides. A single-concept action must state its actual scope. Never silently widen a selection into an import of the entire source. Check Ask first, repeated confirmation and a revoked link.

### State and access

Check the final extraction receipt twice, an interrupted reduction, an older companion, invalid references, a stale input revision and a user who loses access. Check that a second visit reuses the saved result and incurs no model call. Verify that opening an old source does not start synthesis. Recheck source removal and recovery when the storage path changes.

### Mobile and accessibility

At 320, 360 and desktop widths inspect the first screen, expanded examples, the last point and the creative action. Check touch, focus, Escape and return focus. The Assistant button must leave the last paragraph and actions readable. Check that a citation preview does not move the reader. Include missing summaries and a long heading.

## Reader integration review

The isolated reader in `03b523f8` passes the existing outline ID on **Organize saved points**. The first release candidate needs to pass `synthesizeVideo: true` on new authorized Library video reads as well. Check the actual command, plain-language subscription notice, final receipt and automatic continuation. An ordinary page visit must never enqueue this work.

The original Apply action passed only the concept description to the copy dialog. It omitted the text of steps and conditions and disabled the in-app action. Brainstorm used the overview for every direction. With a long message the brief builder removed source context, and long quotations could leave only timestamps. The server verified selected references but did not carry them forward to the model as usable passages. Verify the repaired path on the reviewed request and the first actual Assistant input. Include a later qualification, long quotations and a source edit before Send.

The existing destination picker compares the complete video. Keep the scope clear and use explicit consent. Shortlisting an idea on one device must not implicitly link it or authorize a later comparison.

## Saved source size check

On 16 December a read-only query applied the evidence span check to all 62 findings across the 16 saved parts. All 47 speech references and 15 on-screen references resolved. The candidate input shape measured 36,359 bytes in PostgreSQL, including field names and separators. This exceeds the ordinary 24,000-byte Mac snapshot limit.

With the initial 20,000-byte grouping limit, the first 36 points measured 19,592 bytes. The next 26 measured 16,767 bytes. This predicts two intermediate passes and one combined result. It is an input calculation. No model ran and no output was accepted. Check that the combined result connects an early principle to the later feedback and revision example. Check the source links from both parts. Revisit this estimate if the contract changes.

## First integration

Merge `2cf98a78` combines [the server](knowledge-v2-video-synthesis-server-verification.md) and [the reader](knowledge-v2-video-synthesis-reader.md). Commit `5955be37` connects the new video extraction command to synthesis. The button explains the subscription use for extraction, organization and creative suggestions. The browser test checked the request, consent and identical replay after an uncertain response. Earlier completed reads retain their separate action.

The 56 combined tests passed including both offline browser suites. Scoped strict TypeScript passed for 24 changed entries and their imports. This check predates the full creative context handoff.

The routine inventory left the shared volume below its 22,884,901,888-byte build reserve. The Form checkout had three local commits. Under the owner's one-time exception the coordinator checked the completed session, exact revision, clean tree, idle processes and seven compiler packs twice. Only the server production cache was cleared. Free space rose from 21,418,483,712 to 24,803,962,880 bytes. The preview ID, build output and commits remained intact.

The first full routing run passed the extraction and synthesis fixtures. The subsequent Assistant integration tests failed at startup. The imported outline reader loaded the application Prisma client with no default database URL. The fixture now binds that import to its existing disposable client. The rerun leaves production database settings unset.

## Remember one concept

Keep the existing whole-video destination separate. The concept action must show the precise idea and destination before confirmation. Use saved, source-backed material with the original references. Exclude the user's brief, private notes and creative suggestions. A repeated action cannot add the idea twice. Revoked or stale evidence must stop the action. Verify the destination workflow on disposable data only.

## Integrated database rerun

On `bfd2d763` the full `scripts/test-studio-ai-routing.sh` run passed against disposable PostgreSQL 17.10 and pgvector. All SQL assertions and 148 Node tests passed with no skips or cancellations. The live flags were disabled and default database environment variables were unset. All 18 Assistant cases passed. The new synthesis assertions reported 31 extraction batches and 15 saved digest stages. The scoped strict TypeScript check passed for 25 changed entries and their imports.

This result covers the merged server and reader, including consent on new reads. It predates the subsequent creation and single-concept changes. The model outputs in this check were synthetic.
