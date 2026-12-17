# Library video context and Brainstorm recovery

17 December 2026 · Studio release ea3add71 and Companion 106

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
- Strict TypeScript passed for the changed entries and their imports. Git whitespace checks passed. These checks do not establish live model quality, production lock duration or physical microphone behavior.

## Production release and acceptance

On 17 December 2026 the owner authorized deployment and the Mac update. The owner will test a different Library video. The clean release branch advanced from `76bd15f4` to `ea3add71` by fast-forward. A rollback rehearsal checked 293 historical checksums, one pending migration, schema, grants, the migration ledger and 102 Knowledge tables. A fresh connection confirmed no changes.

No eligible device jobs or leased embeddings were active. The paired Substo Mac started Companion 106 at 12:39:54 UTC. Processing stayed enabled with Setup 14. The heartbeat was fresh with no block. Both provider startup checks passed. The Source Assistant and script route checks retained the existing order. Estio had no paired device. No signed-in browser or model test was part of this deployment.

Routine cleanup left 22,219,960,320 bytes free. The companion floor plus build reserve required 22,884,901,888 bytes. Under the local gate, one idle release compiler pack freed 2,520,379,392 bytes. The previous build ID stayed intact. The deploy started with 24,714,072,064 bytes free. The lowest sample was 18,454,917,120 bytes. The script exited with 21,128,896,512 bytes. The final inventory showed 21,129,859,072 bytes. Recheck before another build.

The owned migrate-only deployment completed at 12:50 UTC. The working directory was clean at backup check. It generated 101 pages and preserved all 63 Studio tenant routes. Migration `20261219293000_studio_verified_video_context` applied. PM2 reported green, the Studio worker, scraper and viewing relay online. Caddy switched to green. The 20-second soak passed and blue entered the 900-second drain. No rollback occurred. The guard manifest confirmed build `fsGhPVr5rsM13Mvpx7HFE`. Both home pages served it through Cloudflare. Estio health and version returned 200. Substo blocks these two routes by design. The Library and Ask AI client files from the build manifest matched both live hosts byte for byte.

All 294 applied migration checksums matched. No migration remained pending. All 366 citations matched. The existing unlinked read contained 62 supported points across 16 parts. Running automatic selection on that saved data included both methods, 16 distinct quotes and zero missing references. No new extraction, AI request, draft change or shared Knowledge link ran during verification.

The build retained the protobuf import and browser-data warnings. The installer reported 67 dependency findings, including 37 high and three critical. Applicability remains unverified. Dependencies stayed pinned.

The owner will check short feedback, the editable brief and script quality with a different video. The original cause of the earlier startup failure remains unconfirmed. Recovery passed offline.
