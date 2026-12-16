# A map for any video

The first question is “What can I understand or use here?” A tutorial is one possible answer. The source determines the structure. A brand, user profile or topic name does not determine it.

## Reading principles

- Lead with a short summary. Make it clear when only the description was available or the summary covers limited text.
- Give related points a meaningful heading. Keep the idea, its reasons, qualifications and examples accessible together. A long source can need several levels.
- Show a procedure only when the material connects actions to an outcome. Preserve the difference between sequence in the recording and sequence required by the method.
- Keep speakers and their claims together. Preserve uncertainty, exceptions, rebuttals and open questions. A frequently repeated view is still a view. Do not infer the viewer's beliefs or a brand's position.
- Put exact quotes and timestamps behind unobtrusive references. Support touch and keyboard use. Opening a citation must preserve the reading position.
- Make proposed applications distinguishable from the source. Keep a reusable group intact when drafting an adaptation. Sharing still requires a destination and consent.

## What to check

These examples are tests for the same principles. They are not categories to hard-code in a prompt.

| Source shape | Useful first view | Failure to reject |
| --- | --- | --- |
| Demonstration | Outcome and connected steps, then examples and constraints | Forty labels for one method, or an example tool presented as essential |
| Interview with incompatible viewpoints | One shared question, each speaker's explanation and its limits | A merged conclusion that neither speaker made |
| Talk interpreting a text | The interpretation, supporting passage and alternative readings where present | An interpretation promoted to fact or attributed to the viewer |
| Discussion of a public proposal | The proposal, reasons for and against, conditions and unanswered questions | A prediction presented as a verified outcome or an invented opposing side |
| Independent suggestions | Ideas grouped by purpose with examples | Numbers that imply the suggestions must be followed in order |
| Incomplete read | Saved parts, progress and an explicit gap | A complete conclusion inferred from partial input |

## Existing recording check

A read-only check on 16 December found 62 saved findings across 16 parts. They use 40 distinct leaf paths and 46 different editorial use labels. One top-level topic contains 56 of the findings. The saved summary is available. The [example adaptation](knowledge-v2-video-map-example.md) illustrates one possible use.

The initial development presenter kept 62 distinct keys and 62 numbered references. It exposed three groups and ten timed sections. This only tests coverage. It does not show that the section titles explain the material or that every step belongs to one method. The final review must also check unrelated advice and opposing claims.

## Transcript guidance review

Commit `4e2b622c` adds guidance for video extraction and optional Knowledge comparison. Review found that the first implementation could change guidance from one part to the next when the source had no URL. Commit `2cab34a0` uses the selected transcript, uploaded transcript or saved speech units as sufficient context. It also removes a blanket rule against leading with attribution from the media prompt. The model must preserve qualifications and avoid inventing a consensus, another side or a sequence.

The [59 focused tests and strict compilation](knowledge-v2-video-method-generation.md#coordinator-review) passed. This is a local implementation. A live model run was not part of this check.

After the ordering safeguard, the same saved read still had 62 distinct keys and 62 numbered references. All ten sections had time ranges. Twelve examples matched a method in the same section. Eleven points retained their claim warning. Every point appeared in its topic draft. The presenter did not infer a mandatory procedure from 28 method labels. It kept the recording order and topic groups instead. The longest topic draft contained 56 points and 9,093 characters. It is suitable as full source context. It would be too long for a quick explanation.

## Map review and release preparation

Commit `943b97c5` added the [summary, topic map, numbered quote previews and local draft](knowledge-v2-video-map-verification.md). The first draft copied every item under the selected topic. The follow-up addresses the 9,093-character case by keeping a short outline, one section and the full context available separately. No fresh analysis of the recording is required.

The generation, routing, agent, outline and source tests passed together on the integrated code (109 tests). The hosted worker and Companion import checks both passed with network access limited to the local fixture. No schema or migration file changed relative to `4c4d12e1`.

The routine prebuild check left 22,185,058,304 bytes, 699,843,584 bytes below the required reserve. Two local commits in the Form checkout prevented automatic cleanup. With one-time approval, the coordinator verified the idle checkout and the seven compiler packs twice. Only its webpack server production cache was cleared. The measured gain was 3,387,953,152 bytes. The local commits, preview build ID and build output remained in place.

## Combined map and brief verification

Commit `22f09868` adds [outline, section and full topic choices](knowledge-v2-video-brief-scopes.md). The combined run passed all 114 tests. It included the phone and desktop fixtures, editor state, clipboard fallback, extraction, routing, assistant, outline and source tests. The intermediate type check caught an outdated test argument while the scope change was in progress. The final strict run passed all 17 changed TypeScript entries and their imports.

The read-only presenter check used the owner's original 16 completed parts in memory. It retained 62 unique findings, 62 numbered references, 11 claim warnings and 12 linked examples. The three topics contain 56, one and five points in map order. All ten sections have distinct headings and time ranges.

- The largest topic has eight sections. The partial outline kept all eight headings and eight timestamp links. It contained 2,540 characters, including the default goal and constraints. The full topic draft contained 9,206.
- The eight focused drafts ranged from 1,244 to 1,978 characters. Each included all the original statements in its section. The full draft included every statement in the topic.
- None of the topics established an explicitly numbered sequence for one shared task. This recording uses the brief action and source order. The display makes no claim that the presenter required that sequence. These checks cover saved material and structure. They do not grade each idea or measure new model output.

The test did not submit another read or link any video. Before the integrated build, the paired Mac reported Companion 101, no running jobs and no leased embeddings. Three repository jobs remained queued. Both editions reported zero paid holds and recent settlements.

## Release checks

The clean task build on `54124a50` produced 101 static pages and build ID `jJSgU6qJ5jlrDI4N3q8k7`. The build skips general type validation. The separate scoped check passed. The wider TypeScript run reached Node's default heap limit. The build repeated the existing protobufjs warning.

Free space on the shared volume measured 25,553,256,448 bytes before the build, 17,066,946,560 at its lowest and 18,744,164,352 at exit. Clearing this task's idle compiler cache released 3,657,830,400 bytes. The preview remained available.

At 13:42 UTC the remote and the clean canonical checkout both matched `54124a50`. The production manifest still showed green `4c4d12e1`. The owner approved deployment with migrate-only and the idle Companion 102 update. There are no new migrations. The paired Mac had three old repository requests with no matching watch token, zero running jobs and zero leased embeddings. No work was dispatched to verify the video.

## Production verification

The canonical deployment ran from clean `release/studio-go-live` at `54124a50` with `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. The script exited successfully at 13:54 UTC. All 287 migrations were current. The inactive slot passed health and traffic checks. No rollback occurred. The schedule and Bin tasks were checked. Dependency installation reported 67 audit findings, including three critical findings. This report does not determine reachability or change dependency versions.

The blue manifest, canonical build, public HTML and version endpoint agreed on `KmKMCgxWN1IGT3lqj7HYF`. Health passed. The active web process, Studio worker, scrape worker and viewing relay reported online. Free bytes measured 24,553,979,904 before the rollout, 20,812,201,984 at the lowest sample and 24,548,896,768 at exit. The post-release inventory reported 24,544,907,264 bytes free.

A watch ran during verification. The coordinator waited for it to clear. The next check found zero active jobs, no leased embeddings and only the three obsolete requests. All three still had zero attempts. The idle Mac restarted at 13:55:08 UTC. Companion 102 reported processing enabled, Setup 14, E5 and both CLI admissions by 13:56 UTC. Estio had no paired device. Both editions showed zero paid holds and recent settlements.

The source still had one extraction request from the test window. Its 16 parts succeeded with 16 attempts and zero current Knowledge destinations. The released map component rendered the saved results in memory from a read-only query. It returned 62 distinct points, 62 quotes and ten sections across three topics. The largest topic had eight sections. The page component offered **Draft a brief** for this recording. No new extraction, destination, setting change or paid call was requested.

Two attempts to open the live page reached sign-in. The desktop bridge had no available browser window. Signed-in acceptance remains open. Phone, keyboard and citation interactions passed on fixtures. The deployment verifies the installed prompt and runtime. It does not measure new model output. Keep new extraction separate from reading old results.
