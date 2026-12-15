# Choose when a Library video enters Knowledge

Owner decision, 15 December 2026. Applies to Estio and Substo. Tracker 4.8 builds on [the two video checks](knowledge-v2-video-intake-baseline.md) and sections 6.5 and 13 of the [architecture](../knowledge-v2-architecture.md).

## What the user sees

1. Save a video in Library. The default destination is the video itself. Keep transcription, OCR, correction, summary and source-specific takeaways with that record. Respect existing model permissions. Show the available findings and their supporting passages in the video's Knowledge tab. Explain an empty result or missing evidence. Keep the normal import short.
2. Offer **Add to Knowledge** on the video. Allow an optional destination during import. Use the same picker in both places. A user can dismiss a suggestion or leave the picker without creating anything. Display only destinations the current member can use.
3. Search existing subjects and nested topics by name and path. Show the full path for repeated names. When there is relevant evidence, suggest an existing destination using the source title, description or extracted findings and the authorized search. Explain the match. Do not select or submit it automatically. Creating a new subject or a child topic remains available even when search finds nothing.
4. Check for an existing name in the selected parent. Offer the existing path first. Show the full destination, the review setting and what will happen before confirmation. The action must say where it saves the findings. Avoid empty subjects when the user cancels or creation fails. Recheck access, parent, source and destination on submit.
5. On explicit confirmation, compare with current Knowledge. Reuse evidence when a Statement is already supported. Handle revisions, conflicts and approvals through the existing pipeline. Honor the selected topic in the saved work and any proposals. Keep the source link and exact citations. Show progress, results and a link to the destination or pending changes.
6. Show existing destinations when reopening the video. A repeat action for the same version and destination must not duplicate changes. A different destination must not silently replace an existing link or its history. Removing a link stops future learning for it. Keep independent video data, approved Knowledge and historical citations.

## Conditions to enforce

- The current Library form passes extractKnowledge by default. YouTube discovery also starts intake. The current SQL request and wait paths fall back to the last subject or the subject with the most accepted findings. Remove these defaults at both the interface and the database boundary. Old clients and transcribe-only requests without a destination must stay in Library.
- A blocked transcription notice alone is insufficient permission. Check retries, duplicate import, re-transcription, delayed OCR, correction backfill, automatic sweeps and reconnect. They must not assign a video to a subject. Continue only previously authorized work with a valid destination. Preserve saved history. Do not treat a legacy inferred subject as proof of consent for new work.
- Separate a manual Library import from an existing, explicitly authorized channel watch with its own destination. Respect withdrawal and access changes. A matching channel name alone confers no permission.
- Keep source-only results out of shared Knowledge search, Ask AI, Review, embeddings and topic summaries. Preserve Library visibility rules. Do not add a paid call or send data to another provider for a suggestion.
- If evidence is still processing, keep the confirmed choice and show its status. Never substitute another destination after an access change, merge, deletion or switch of Location. Reuse stable topic identities and request IDs. Verify concurrent creation and repeated submissions.

## Verification

Use disposable records to exercise import by link and discovery, no selection, cancellation, missing Mac, late OCR, explicit watches, replay, revocation and isolation. Include duplicate topic names in separate branches and a destination outside the first page. Verify keyboard search and focus, phone widths, empty states, unavailable destinations and the existing subject creation flow. Prove that a Library-only import creates zero shared entries or work. Confirm that an explicit choice starts one scoped comparison and preserves the exact destination through resume.

For the approved live checks, keep the 19-minute video in its existing subject. Confirm the 40-minute video is still unlinked before the test. Use one separate test subject with Ask first. Keep its proposals pending. Report accepted and pending counts separately. Do not publish, approve, or remove test data.
