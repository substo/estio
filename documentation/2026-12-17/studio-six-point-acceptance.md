# From a Library video to a working script

17 December 2026. Local integration through `8471584b`, starting from `2e082c33`. The six changes share one editor, draft identity and source. No live changes were part of this verification.

## How a creator uses it

1. Open a video in Library. In Knowledge, read the overview and expand a concept. Inspect its supporting points or open all saved points.
2. Select **Brainstorm with AI**. The first click requests ideas on the paired Mac. The overview and concepts stay above the ideas. **Context** shows what Studio can use. Web research starts off.
3. Give feedback by voice, text, vote or swipe. Save a promising idea for later without starting another run.
4. Select **Use idea**. Edit the brief in the Script editor, then select **Write script**. Inspect the proposal before applying it.
5. Return through **Resume script**, the Library **Script** tab or **Open brief and script** in Content. **Back to source** identifies the same draft.
6. Use **Save to Knowledge** separately. Choose a complete concept for Review, or compare the whole video with a destination. Confirm the destination before sharing.

## Six assignments

| Owner and evidence | Responsibility | Integration check |
| --- | --- | --- |
| [1. Navigation](studio-01-navigation.md) · `60a069dc` | Bring previous links, earlier answers and both entry points into one editor. | The first confirmed Brainstorm turn refreshes the source list once. A later turn keeps the same draft. The 109-record fixture checks the 100-link limit. |
| [2. Ask AI](studio-02-assistant.md) · `607786e6` | Keep one resizable right panel, one narrow-screen sheet and a compact composer. Put optional controls in settings. | Resizing and closing preserve input. The writing and video conversations stay separate. Clip and transcript prompts preserve unsent words. |
| [3. Editor](studio-03-editor.md) · `913e6adf` | Support direct writing, drag, keyboard moves and scoped AI edits. Separate review status from archive. | A saved selection identifies the right occurrence of repeated text. A stale selection blocks Send. Applying a change requires review. |
| [4. Mac](studio-04-mac-status.md) · `989550dd` | Show one authorized Mac control beside AI usage in both editions. | Opening it checks the saved report. Shoot no longer requests an unused second report. Video readiness and Text work remain separate. |
| [5. Brainstorm](studio-05-brainstorm.md) · `facb6f40` | Keep feedback, bookmarks, dictated comments, dynamic questions and earlier choices together. | Retry uses the original turn. Feedback can request a new set. Idle time, reading and bookmarking never authorize a new request. |
| [6. Knowledge](studio-06-knowledge.md) · `e11d647f` | Guide the choice of a full method, other concept or whole video. | The last Ask AI answer can suggest a parent concept through a matching quote. A separate destination preview controls what gets saved. |

## Integration decisions

- **Context.** Automatic selection starts with the overview. It adds complete concepts and exact quotes in source order while their combined observation fits 8,000 UTF-8 bytes before the creative brief. It skips any incomplete or oversized concept. Choose a named concept for a focused request. The final observation limit is 16,000 bytes. The entire model snapshot has a 23,000-byte limit. Optional examples yield first.
- **Research.** The active profile, reviewed notes and accessible internal material inform the first round. Approved hooks and templates are examples. A requested Knowledge read can supply additional evidence. The model must distinguish the source demonstration from the creator's actual capabilities. [Research eligibility](knowledge-v2-video-research.md) applies.
- **Control.** Studio checks the source, read, selected concepts, evidence revision and draft on the server. It returns the scope for reload and retry. A Brainstorm turn can supply questions, interactive options or Concept proposals. It cannot apply a script. Only the creator's explicit comments can enter the admin memory review here.
- **Dynamic controls.** Studio uses its existing A2UI-style parser and renderer. It accepts a limited set of model-generated controls. It can show choices or idea cards when the reply contains them. A plain answer can still become a brief. Studio never turns arbitrary numbered sentences into actions.
- **Writing.** Each idea in the earlier chat has its own **Use idea as brief** action while the brief is empty. A text-only answer retains **Use as brief**. The server resolves the selected card, checks the original read and keeps the selected turn through brief edits. Write script uses a separate request. It does not replace the script automatically.
- **Sharing.** The guide checks a current answer's actual quotation and position against the saved read. A matched step suggests the whole concept. It rejects stale, unrelated and mismatched evidence. A manually entered request ranks the visible choices by words. A paraphrase without a matching quote or shared wording can miss. The user can always choose directly. No ranking operation saves anything.
- **Limits.** Votes and bookmarks remain in this browser. Unsent feedback stays in this tab. The full-screen Live Assist session and single website block action retain their own controls. The Mac status is for eligible Location admins. The mobile browser tests simulate touch and speech.

## Combined checks

- The combined suite passed 286 tests with no skips. It used the project JSX test configuration, Node module mocks and serial execution. Coverage includes editor and navigation behavior, mobile layouts, permissions, source evidence, Knowledge sharing, header and Assistant controls. Browser tests used local responses.
- `scripts/test-studio-ai-routing.sh` passed the SQL assertions and 150 Node tests on disposable PostgreSQL 17 with pgvector. The first test run requested a card from a plain-text answer. The corrected test asks to save that reply and verifies that the earlier brief cannot be overwritten.
- The device fixture captured a synthetic Codex request. It contained a complete three-step method, a rain exception, two attributed viewpoints, the active profile and eligible examples. The chosen pitch survived a newer turn and a 4,000-character brief edit. The write request retained the brief and cleared the Brainstorm restriction. No provider or paid API ran.
- Repeat keyboard tests exposed a focus race when selecting a suggested note. The editor now takes focus before keyboard navigation resumes. The test waits for the saved list entry before selecting Forget. It checks keyboard focus at 360 and 1280 pixels.
- The scoped TypeScript check included all 87 changed TypeScript files and their imports. It reported 35 errors in unchanged dependencies. Repeating the check with the starting sources at `2e082c33` returned the same files, lines, error codes and messages. No changed file had an error. This check did not cover the full repository.
- The disk preflight measured 18,333,679,616 bytes free after routine checks. The build needs 22,884,901,888 bytes. The approved release cache alone would leave about 1.43 GB short. The task checkout has unpublished work. The coordinator initially deferred the full build pending the task-cache decision.
- The new behavior needs the pending migration `20261219292000_studio_video_research`, web release and Companion 105. Signed-in acceptance, physical dictation and live idea quality remain open. The [previous live test](knowledge-v2-live-brainstorm-brief.md) used the earlier interface.

## Local production build

On 17 December the owner approved the idle task compiler packs for this build. At 10:07 UTC, the routine preflight measured 19,421,405,184 free bytes. The task volume and companion home shared the same device.

The Mac gate serialized cleanup and the build. The coordinator checked paths, owners, mounts, links, pack identities, Git status, active processes, open files and both build IDs. Cleanup removed four task packs and two release packs from `.next/cache/webpack/server-production`. It stopped when the available space passed the target. Free space rose from 19,418,935,296 to 22,938,275,840 bytes. The previous task preview was cloned into a private temporary directory before the build. Its ID remained `y3jeBRzftle2MQowd9-4X`. The release ID remained `5ggzEcFVSOxQmdo9tGBZ-`.

The clean task commit `e08b0e43` passed `npm run build` at 10:13:11 UTC. Build `aLXf-UwmUiMHGClE8XJ_6` generated all 101 static pages. The manifest and compiled files retained all 63 Studio tenant routes from the previous preview. These include the Library and Content pages and the brief, agent, memory, Mac status and Knowledge extraction endpoints.

Available space measured 22,942,650,368 bytes at startup, 15,409,401,856 at the lowest sample and 16,968,032,256 at exit. Recheck the reserve before any release build. The one-time task-cache approval does not cover regenerated packs.

The build used public configuration, test keys and a loopback database placeholder. Next.js reported the protobuf dynamic import and outdated browser data. The isolated build omitted viewing-session secrets and logged the corresponding warnings. Next.js skips type validation. The separate scoped comparison above covers the changed files. No push, production migration, deployment, Companion restart or live model test ran.

## Release preflight and paired Mac update

On 17 December the owner authorized deployment, the paired Mac update and a signed-in test on the existing video. The coordinator pushed a fast-forward from `54b94bab` to `76bd15f4`. The clean canonical checkout matched the fetched release branch. The production guard still reported green `54b94bab`, build `5ggzEcFVSOxQmdo9tGBZ-`, at 10:26 UTC. No web deployment or permanent schema change ran.

The production ledger matched all 292 applied migration checksums. The only pending migration was `20261219292000_studio_video_research`. A bounded transaction rehearsed it, checked the function grants and rolled back. A fresh connection matched the original schema, grants, ledger, 102 Knowledge tables and all 366 exact citations.

The idle release cache yielded 2,739,015,680 bytes under the Mac gate. The release build ID stayed intact. The repeated inventory measured 21,861,396,480 bytes free against the 22,884,901,888-byte requirement. The active task checkout failed automatic cleanup eligibility. The newly generated task packs remained intact.

The companion had no running jobs, eligible pending jobs or leased embeddings before restart. The three older queue entries lacked current watch authorization. The existing LaunchAgent restarted from the canonical checkout. At 10:23:57 UTC, Companion 105 started with its original pairing and Setup 14. Later heartbeats confirmed healthy status, processing on, no local block and both subscription startup checks. Substo had one paired device. Estio had none.

A read-only check used the video's saved data with the new context selection code. All 62 points in 16 parts had quotes. Automatic mode selected the overview and six quotes. Neither complete method fit the automatic selection limit. The two individual selections fit with nine and eight quotes respectively. The video stayed unlinked.

The shared browser showed the sign-in page. The two writing routes still allowed Claude fallback. No AI order change, generation, draft edit, paid request or Knowledge link ran. The signed-in test must still check feedback, the editable brief, Write script and the saved result.

## Production rollout and live video checks

On 17 December the owner authorized the regenerated task cache for this release. The coordinator confirmed ownership, idleness and the unchanged preview. Removing the two needed compiler packs freed 2,767,585,280 bytes. The local gate stopped the first deploy before the server lease. Putting the Apple tools first on PATH selected Apple's Python. A local inheritance test reproduced the failure. Python 3.11 passed the same test. The owner authorized the retry.

The repository deployment script ran in migrate-only mode from the clean canonical checkout. The fetched release tip and guard manifest both matched `76bd15f4` after publication. The release generated 101 static pages. All 63 Studio tenant routes had compiled files. Available space measured 24,604,684,288 bytes at launch, 18,286,841,856 at the lowest sample and 21,483,773,952 at exit. The post-release inventory measured 21,483,991,040 bytes. Recheck space before another build.

The backup check found no working directory changes. The deployment applied `20261219292000_studio_video_research`. The worker and target passed readiness checks. Caddy switched to blue. The 20-second soak passed and the old green slot entered the 900-second drain. The script exited successfully at 11:04 UTC. No rollback occurred. PM2 reported the blue web process, Studio worker, scraper and viewing relay online. The public home pages for Estio and Substo both returned 200 with build `MpBYr7JDDn0_Zb82t-VPe`. Estio health and version returned 200 and matched the release. All 293 applied migration checksums and all 366 citations matched. No migration remained pending.

The build reported compiler and browser-data warnings. The production install reported 67 npm audit findings, including 37 high and 3 critical. Their applicability needs review. The rollout kept the committed dependencies.

Companion 105 retained its start time, pairing, Setup 14 and processing switch. Substo had a fresh heartbeat with no local block. Estio had no paired device. No active job or leased embedding appeared during the post-release check.

The production read returned 16 parts, 62 verified points and two methods. The video stayed unlinked. The following measurements use the released code with the standard initial creative fields. They cover the video observation only. They are not model usage or a generated answer.

| Selection | Quotes | Bytes before brief | Bytes with default brief |
| --- | ---: | ---: | ---: |
| Automatic overview | 6 | 6,172 | 7,986 |
| First method | 9 | 9,314 | 11,128 |
| Second method | 8 | 10,054 | 11,868 |
| Overview plus first method | 11 | 11,737 | 13,551 |
| Overview plus second method | 11 | 12,958 | 14,772 |
| Overview plus both methods | 16 | 18,523 | 20,337 |

Automatic selection reserves space for the creator by limiting its initial material to 8,000 bytes. It selected neither complete method on this video. The overview with either individual method would have fit the 16,000-byte observation limit with the default brief. The combination with both methods exceeded it.

The shared browser redirected the Library link to sign-in before and after deployment. The owner approved temporary Codex-only routing for the signed-in test. The test did not start. No shared AI settings changed, no paid call ran and no new draft or Knowledge link was created. After sign-in, test an initial round and a focused response to feedback, save a selected idea, edit its brief and use Write script. Check the same draft from Library and Content. Restore the original order only if unchanged.

## Signed-in workflow on 17 December

After sign-in, the coordinator used the shared browser at a width of 539 CSS pixels. The user had opened the source. The Mac status control showed video readiness and enabled text processing. Ask AI opened and closed as a sheet. The Knowledge picker offered the whole video and two workflows with three and four steps. Selecting the first workflow opened the destination search. The coordinator closed it without submitting. Both link counts remained zero.

The first Brainstorm click returned HTTP 503 after 10.3 seconds. Studio saved a linked draft and a failed turn with no model round. The interface reported lost contact. **Retry same request** recovered the failure. **New ideas** succeeded on the same draft. No second draft was necessary. The first request failed during admission. The available information does not identify the underlying exception.

| Saved turn | Material | Result | Job time |
| --- | --- | --- | --- |
| 1 | Automatic overview | Failed before dispatch | No job |
| 2 | Automatic overview | Three ideas | 35 seconds |
| 3 | Selected method and typed feedback | Three revised ideas | 28 seconds |
| 4 | Selected method and edited brief | One script proposal | 29 seconds |

Each successful request included three Knowledge matches, one past hook and zero templates. The input to the writing job matched all 1,340 characters of the saved brief. All three jobs completed on device Codex. The test used internal research only. No paid usage was recorded. The coordinator restored the exact original AI settings and verified them against the saved audit entry. The Mac had no active job.

The initial angles were generic. Selecting the method and supplying a goal together improved relevance. This test cannot separate those two effects. The selected idea became a blind comparison. The script distinguished planning in Studio from building the skill externally. It marked the sample measurement as illustrative and left the result open. The past-tense narration assumes the creator completes the experiment before recording. Verify the actual builds and measurements before filming. Some supporting quotes concern the original tutorial and do not establish the proposed experiment's outcome.

**Use as Script** saved the proposal exactly as an editable draft with 183 spoken words, nine narration blocks and 13 visual notes. Both **Back to source → Script → Resume script** and **Content → Open brief and script** reopened the same record. The opening and ending survived both returns. Selecting narration exposed **Suggest edits**. No additional generation ran. The earlier draft stayed separate. No approval, publication, render, shared memory change or Knowledge write ran.

The brief and the script are usable for planning. The draft title still repeats the source title. The Context panel displayed an older Companion requirement when it opened. The test did not use web research, microphone input, physical touch gestures or live template retrieval. First-click reliability and automatic method selection remain open.
