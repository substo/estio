# Library video context and Brainstorm recovery

17 December 2026 · Local candidate for Studio and Companion 106

## What the owner saw

The [signed-in test](studio-six-point-acceptance.md#signed-in-workflow-on-17-december) used the previous release and Companion 105. The analysis suggested three ideas before the interactive session started. Closing the live session revealed these earlier suggestions. The two sets had different inputs and no shared round number.

The video had 62 points. Automatic selection used six overview quotes. Including both methods required 16 distinct quotes and 20,337 bytes with the default brief. The browser selected material within 8,000 bytes. The server checked the observation against 16,000 bytes. Both checks ran before a provider could measure tokens. The earlier HTTP 503 left one saved draft and no model round. The stored error did not identify the underlying exception. There is no evidence that the context checks caused that failure.

## Local changes

- The overview, connected concepts, saved points and read controls stay together above Brainstorm. **Read again** opens the input selector and confirmation. Opening it does not start a read. Original suggestions and their existing bookmarks remain available under **All saved points**. **Resume brainstorm** opens the interactive rounds.
- One click starts a round. A creator can first select a supported concept or dictate a few words. Studio asks for short choices that follow the requested purpose. A research source does not establish a promotional goal or a product capability.
- Automatic selection includes every complete concept with available quotes. Studio rebuilds the selection from the authorized source, checks the revision and pins the quotes. Previous rounds retain their original selection. A round that uses only the overview can include all supported concepts on the next request.
- Migration `20261219293000_studio_verified_video_context` preserves the full video observation, preceding matching exchange, current brief, approved memory and relevant creative context. It replaces three constraints and three snapshot functions. The database still locks the selected source. Review and job exceptions require a Studio agent video observation at round zero.
- Companion 106 sends this material to the native provider without the earlier 24,000-byte snapshot or 64 KiB prompt checks. The provider can still reject an oversized input. Automatic selection does not send every raw transcript line or the entire chat history. Form fields, output validation, unrelated workflows, access rules, paid authorization and paid transport limits remain in force.
- A transient first-round database error can trigger one more queue attempt for the same subscription video request. Studio rechecks the source and uses the same request ID. A committed request has priority. A persistent failure leaves a recoverable draft. The user can retry with the previous short direction. Older failed messages collapse after a newer turn. Diagnostics omit the prompt, quotes and account details.

## Offline verification

- The final 47 focused tests passed. Chrome fixtures exercised widths of 320, 360, 1,024 and 1,280 CSS pixels. They covered reading controls, keyboard access, simulated dictation, resuming a round, changing its selection and retrying a short instruction on the same draft.
- The Companion test captured more than 64 KiB of multilingual input through a simulated Codex process. It verified the complete snapshot at the CLI boundary. Oversized unrelated requests still failed before dispatch.
- The disposable PostgreSQL 17 and pgvector routing suite passed its SQL checks and 150 tests. A synthetic model request exceeded 24,000 bytes. It retained both methods, exact text, approved context and template access. Two consecutive simulated 503 responses left one failed turn and zero queued reviews. A simulated database cancellation followed by recovery created one review.
- Strict TypeScript passed for the changed entries and their imports. Git whitespace checks passed. These checks do not establish live model quality, production lock duration or physical microphone behavior. The full release build remains open.

## Release and acceptance

Apply the migration after `20261219292000`. Rehearse the table locks before release. Update the idle Mac to Companion 106 before using longer video inputs. No production change or paid request was part of these checks.

After release, check the existing read without extracting it again. Confirm the saved point count, both complete methods and 16 distinct quotes. Keep the original video available for research. Use a creator interview or a recording about making a script from research for the separate content test. Start with one short direction. Check whether each idea shows a specific task the viewer can repeat. Verify that the chosen idea opens an editable brief and that a rejected claim stays out of the script.
