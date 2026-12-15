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
