# Combined Knowledge page release checks

15 December 2026. Release base `ae735daa`. First combined candidate `e19c03e1` was held before the build and push. The live web release stayed at `a023f872`. No removal, forced replay, Mac update or deployment ran.

## Search and reader

The [search tests](knowledge-v2-search-destination-verification.md) passed for effective revision 4 with revision 5 scheduled. All 139 disposable routing tests and the SQL assertions passed. The coordinator's strict TypeScript check passed for 40 changed entries and their imports.

An independent Chrome check used the actual search and Statement pages rendered to HTML, the project’s compiled CSS and synthetic data. Chrome intercepted every request. At 320, 360, 390 and 1280 px, keyboard navigation opened a result on search page two. Its evidence link included the exact revision and current-validity check. Next and Previous showed the correct citation pages. Back to search results preserved the query and page. A stale result showed an explanation and a working return link. Long unbroken text caused no horizontal overflow. The fixture did not use an account or test client hydration. The separate [Next.js reader test](knowledge-v2-page-audit.md#independent-browser-regression) covers reading-level and topic transitions.

## Production migration rehearsal and preview

The first count check stopped before applying the migrations. The database had 432 saved quotes, one more than the earlier report. All matched. The next run reached the preview but its website guard requires Read Committed. The initial Repeatable Read transaction failed with SQLSTATE 25001. A fresh connection confirmed rollback. A later check detected a snapshot difference without recording which table differed. Two consecutive read-only snapshots then matched. The revised check reports table names for any differences.

With Read Committed for the migration batch, all three new migrations and the impact preview ran inside one rollback transaction. Role checks passed. The original 271 applied migration files matched their recorded checksums. A new connection confirmed that the schema, grants, migration ledger, all 98 existing Knowledge tables and all 432 exact citations matched. The preview only checked the existing fictional subject. It did not confirm any action.

**The first preview blocked removal.** It counted nine Statements and twelve citations. The three blocker categories were jobs, external records and dependencies. A separate rollback diagnostic identified the affected tables as `studio_jobs`, `studio_idea_reviews` and `studio_knowledge_commands`. A fresh comparison matched all tracked tables again.

There were 13 completed text jobs for subject topics and 13 associated summary reviews. They use `studio.text_run` with workflow `brand_profile` and review snapshot mode `knowledge_synthesis`. None of the 13 had a paid attempt. The earlier disposable test covered Knowledge jobs but omitted this route. Setup, edits, refresh and paste-removal commands also need an ownership check. An unrelated brand profile, active work or independent dependency must stay protected.

Hold the release until the same preview clears and a disposable test demonstrates removal and recovery with this history. Keep real deletion out of acceptance.

## Work history candidate

The [work history change](knowledge-subject-work-history-verification.md) at `183145ae` adds a fourth migration. The expanded fixture exercises setup, summaries, revisions, command replay and permanent removal. It passed all 140 disposable PostgreSQL tests, the SQL assertions, 73 focused checks and strict TypeScript for 40 changed entries. A separate read-only query matched 13 out of 13 Harbour Library summary jobs to the expected paired reviews, snapshot and prompt version. It confirmed that none had a paid attempt.

The full build passed with ID `zXVGonsmKbluhcfkASnC3` and 110 pages. Both isolated startup tests passed. Next skipped its own type validation. The existing browser-data, cache and protobuf warnings repeated. The build used public release settings and isolated placeholders. Free space started at 24,293,806,080 bytes, reached a low of 16,275,144,704 and ended at 16,665,378,816. The prior 3,775,229,952-byte compiler cache was packed into a 515,855,056-byte archive. File digests matched. The prior preview was preserved.

The coordinator deferred rehearsal while the Mac processed a video. Once Studio was idle, both attempts reached the preview but exceeded the 10-second SQL limit. PostgreSQL reported `57014` inside the reference check while scanning media links. Both transactions aborted. Each fresh connection matched the original schema, grants, ledger, 98 Knowledge tables and all 432 exact citations. The four migrations remain unpublished. No action was confirmed.

The candidate remains on hold. Test the reference check with a larger Location before repeating the timed preview. Keep the existing timeout and retain checks for shared ownership, mixed requests and unrelated records.

## Populated Location performance

The [first optimization](knowledge-subject-bin-performance.md) at `9efa8fd4` reduced median preview time on disposable data from 781 to 454 ms. Confirmation fell from 905 to 525 ms. The SQL assertions, all 140 routing tests and 73 focused checks passed. The application code was unchanged from the successful build at `183145ae`.

The production rehearsal remained blocked. The four migrations passed their permission checks. The preview hit the unchanged 10-second limit during the jobs scan. A fresh connection confirmed rollback against the schema, grants, ledger, 98 tracked Knowledge tables and all 432 exact citations. The coordinator held the push and deployment.

Session-local diagnostic copies of the read queries separated archive assembly from reference checks. The copies used temporary empty Bin tables and a rollback. They returned relation names, aggregate sizes, flags and times. They never confirmed an action. They do not measure the full migration or a live delete.

- The archive was 439 KiB. One complete diagnostic pass took 1,991 ms to assemble the archive and 4,980 ms to check references. This pass found no blocker. Timing varied across executions.
- Separate runs measured about 1,024 ms for foreign keys alone and 4,496 ms for structured references alone. These observations overlap work and are not additive. The largest costs included job records, summary reviews and job events.
- Command receipt matching took 653 to 1,054 ms in measured archive runs. JIT was off. The remaining work is to reduce repeated reading of the archive and unrelated records. A successful timed application preview is still required.

## Successful Harbour Library preview

On 15 December, the [second optimization](knowledge-subject-bin-latency-follow-up.md) at `4731043a` passed the production rollback rehearsal. The actual Harbour Library impact preview took **2.11 seconds** with the original 10-second limit. It counted nine Statements and twelve citations with **zero blockers**. This was the preview only. Nobody confirmed removal, moved the subject or deleted a live file.

All four migration files ran together at Read Committed. Role checks passed. The transaction rolled back explicitly. A fresh connection verified matching schema, permissions, 98 existing Knowledge tables, the migration ledger and all **432** exact citation snapshots. The 271 previously applied migration files matched their recorded checksums. No paid calls, forced jobs, new live sources or privacy erasure ran in this test.

The [disposable benchmark](knowledge-subject-bin-latency-follow-up.md) includes the before and after results. All 140 routing tests and SQL assertions passed. Two sessions exercised concurrent writes and foreign references. The 73 focused checks, 40-entry type check and both startup tests passed during integration. The full build at `183145ae` generated 110 pages. Git confirmed that all application and build inputs stayed identical through `4731043a`. Only the unpublished migration, tests and documentation changed. The new SQL was verified separately against its exact file hashes.

**Next live check.** After the approved rollout, open the fictional subject and preview removal. Cancel it. Verify the three reading levels, one pair of summary actions, search navigation, and the five page changes. Leave pending proposals, files and all live records intact. Destructive acceptance uses disposable data only.

## Release handoff

The coordinator fast-forwarded `release/studio-go-live` from `ae735daa` to `f2d475dbd1dd400a74c44e1a9f18d158c1ff3bec`. Git verified the remote tip. The clean canonical checkout matched the same revision, with no included local changes. The final commit changes documentation only. The four SQL hashes still match the rehearsal. The active task checkout is marked keep for acceptance.

The previous application build remains available. Its idle compiler cache was compressed and all ten file digests matched. The compressed copy uses 516,297,806 bytes for 3,779,039,232 allocated bytes of original cache. After the other build released space, the common volume had 28,138,373,120 bytes available. The Mac reported Companion 93, E5, Setup 14 and no work in progress. Estio had no paired device. No recent paid reservation or settlement appeared in either edition.

Before rollout the green manifest, Estio HTML, canonical build artifact and version endpoint agreed on build `QXpKZji99Tf08tWj_xzZz`, revision `a023f872`. Web, Studio, scraper and viewing relay processes were online. The release handoff does not establish a production deployment.

## Production and signed-in checks

On 15 December 2026 the owner authorized deployment of `f2d475db` and signed-in verification without deletion. The release coordinator combined that commit with the Form design system and video import changes. One deployer ran the migrate-only rollout. The Knowledge coordinator verified the result independently. No second deployment ran for these checks.

- **Release.** Git confirmed that `f2d475db` is an ancestor of the clean canonical and remote `release/studio-go-live` tip `92da9e66e014d5cf48a4f43d157348508ad116bb`. The combined build and five-migration rollback rehearsal passed. The deployment reused the verified build.
- **Production.** At 18:59 and 19:03 UTC the blue manifest, canonical build, Estio public HTML and version endpoint agreed on `VWkoEoCBZ5yLZnGR5Xd_f`. Health passed. The web, hosted Studio worker, scraper and viewing relay were online. One version request returned HTTP 502 before deployment. The next check passed while the old build still served. No rollback was observed.
- **Database.** Two fresh read-only checks matched all 276 migration checksums, including the four Knowledge migrations. None were pending or unfinished. The subject Bin table exists. All 432 exact citation snapshots matched before and after the browser checks.
- **Mac.** Substo reported Companion 93 at cutover and Companion 94 after the coordinated video import update. The version-specific check for 93 then rejected the new version. The same check for the release's version 94 passed. The Mac was idle with processing enabled, Setup 14 and local E5. Estio had no paired device. Both editions showed zero held or recently settled charges. The post-release inventory measured 26,451,464,192 free bytes.

### Signed-in Harbour Library

The checks used the [signed-in Substo reader](https://substo.com/studio/knowledge/subjects/e52c2ec4-b38f-4005-a127-cec81404955a?level=3) at 390 × 844 and 1280 × 840 CSS pixels. These were browser viewports. No physical iPhone test ran.

- **Reading.** The direct link selected Full text. On Services, Headlines, Bullets and Full text selected levels 1, 2 and 3 and changed the visible body. The three views showed 0, 9 and 3 evidence links respectively. After Services → Reading room → Services, the page had three Statements, one Refresh summary and one Edit knowledge card. No horizontal page overflow or “Never learned” label appeared. Two automation attempts on offscreen topic links did not navigate. Clicking visible links completed the round trip at both widths.
- **Removal.** More → Remove subject opened the impact preview in about 5.5 seconds including browser interaction. It fit the phone width. The preview showed 4 topics, 9 Statements, 12 revisions, 12 citations, 6 saved pastes, 13 Review changes, 27 saved conversations, 47 learning jobs, 3 source registrations and 3 saved settings. It listed no blockers. It described 30-day recovery, retained items and stopped jobs. Both Move to Bin and Delete forever were visible. **Only Cancel was selected.** The dialog closed and returned focus to the trigger. The subject remained in the list and reopened. Settings and the subject card also offered removal.
- **Search.** Searching for “lantern” returned three results. The sixteen-day result opened current revision 2 and its saved evidence. Back to search results preserved the query. The result snippets displayed literal Markdown markers such as `**New loan period:**`. This remains a display issue.
- **Other controls.** All takeaways selected All findings. The leaf menu offered Remove empty topic. The fixture had no linked Library item to unlink. Empty-topic removal, unlinking, Bin, restore, expiry and permanent removal retain their disposable-test evidence. File deletion used a synthetic store. No live record was removed, unlinked or edited.

The automatic conversation comparison remains a separate acceptance check. Its earlier web helper pins `a023f872`. For the next read-only check, compare the live manifest with the current canonical build and this new release record. A change from the old web revision alone does not establish a watch failure.
