# Knowledge 4.8 destination verification

## Saved authority

Library imports, Discovery saves, transcript retries and corrections keep evidence on the video. The Knowledge tab shows saved takeaways, their exact quotes and the source summary. Takeaway extraction uses the existing paired-Mac subscription route. The picker searches the current Location and suggests a path from saved text when one match ranks above the others. Private and restricted Library evidence stays on the record.

Migration `20261219279000_knowledge_v2_video_destinations` stores the confirmed Account, app, Library record, subject, destination topic, path IDs, review mode and revocation time in `studio_knowledge_imports`. Its `id` identifies the confirmation binding. Subject-root selections store that root as the destination topic. Each destination has independent transcript and OCR job pointers. Legacy rows have a null `destination_id`. They retain their results and citations and confer no further video intake authority.

Direct video jobs carry the binding ID in `payload.videoDestinationId` and the selected topic in `payload.topicId`. Each intake also stores `source_item.videoDestinationId` and `source_item.destinationTopicId`. The current authorization check is `studio_video_destination_current`. The claim, read and completion paths also match the binding to the job and intake. Channel watches keep their separate consent and connection checks.

4.7a can resolve the binding from the previous intake, recheck it and compare pinned units in `studio_knowledge_library_source_units`. The existing raw and corrected citation paths remain available. 4.6a can use the same binding to authorize explicit allowance renewal. This migration retains the existing shared `import:<record id>` allowance and its debits.

## Disposable evidence

PostgreSQL 17 and pgvector accepted the forward migration. The tests used synthetic media positions, exact quotes and scripted Mac responses. They made no provider calls.

- Link and Discovery route fixtures covered transcribe-only saves and old client flags. SQL request, wait, reconnect, late OCR and correction checks found zero shared intake for videos without consent.
- Confirmation created one comparison in the selected nested topic. Replays and concurrent submissions reused the binding. Concurrent child creation stored one topic. Access, stale paths, topic removal and revocation stopped new work. Explicit channel watches passed discovery, citation reuse, late OCR and withdrawal checks.
- The 18:45 fixture saved 37 speech and 35 slide sections. It accepted one change and left one pending. The 39:56 fixture saved 26 speech and 35 slide sections. It accepted two changes and left one pending. The separate Ask first fixture saved zero accepted changes and one pending proposal.
- Prisma fixtures checked deep-path search outside the first 40 results, repeated names, authorization and Library and bell result links. The changed-module TypeScript check and 102 focused tests passed.
- The Chrome fixture used the actual picker and import form with stubbed commands. It checked 1280 × 800 and 375 × 667, keyboard focus, Escape and focus return, long paths, duplicate names, empty and unavailable search, and explicit confirmation. The diff check passed.

The coordinator owns the combined routing suite, rollback rehearsal, release build and signed-in acceptance. Keep the approved 19-minute video in its existing subject. Confirm the 40-minute video is unlinked before using a separate Ask first test subject. Leave the live proposals pending.

## Coordinator checks before release

The production read-only check on 15 December found one prior import for the shorter video, one enabled source, one active root and a current Substo member. The longer video still had zero imports and zero direct links. Both Library records point to later slides-only captures with applied speech. Their original full passes are older. Use the current capture when checking corrections and new anchors. Do not fetch a fresh copy or combine historical slide runs.

The old import on the shorter video has no explicit destination ID. Use the approved existing subject and confirm it through the new command. Preserve the earlier failed receipts. Verify that recovery accounts for the shared exhausted import allowance even when its original job belongs to the old row. For the longer video, create the separate test subject, set Ask first before confirming the link, and confirm the displayed path and review mode. The inline new-subject option defaults to Automatic.

A trial merge with release `beddd00b` found one conflict in the Library import form. Keep the shared Form styling from `9b841824`, the destination disclosure and the exact comparison path. The default must still omit the destination. Check that changing the URL clears it and that Save and add another cannot carry a previous choice. Recheck the Library detail page after the merge even if Git reconciles it automatically.
