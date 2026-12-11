# Studio Library

Provider semantics, local-candidate changes, known gaps and bundled runtime instructions: [AI workflows](ai-workflows.md).
Library is shared by Estio and Substo and scoped to the active Location. The deployed baseline and release evidence live in [current status](current-status.md); source changes below require canonical integration before deployment.

## Current source capabilities

Saved-source browsing puts cards, platform filters and view controls first. Add source uses the existing accessible dialog. Thumbnails open original platform sources; details keep the original-source link visible. Editing is disclosed through a native keyboard-accessible Edit control.

Details separate source description, saved transcript, AI summary with its recorded basis, and human research notes. Description-only summaries explicitly do not claim to have watched video contents. Transcript summaries use at most the first 20,000 saved characters plus available description. Uploaded transcripts retain the existing attachment/transcription UI. Missing text is reported truthfully; users can refresh metadata, edit saved evidence and request analysis using the existing import/summary path. Knowledge extraction retains its existing action.

Imports preserve validated YouTube channel URLs from OAuth snippet IDs or oEmbed author URLs, never inferred creator handles. A saved video's Watch channel action reuses the existing channel record and record-link transaction. Details link creators and show reverse-linked saved videos. Channel-ID dedupe, active Location membership, origin/tenant checks, source version checks and stable request keys protect saves and retries. Unknown payload and provenance fields remain preserved.

Watching is an internal Library relationship. It does not subscribe on YouTube, approve discovery channels, or enable monitoring. `studio_youtube_channels` remains the manager-controlled approval list used by existing Discovery and its schedules; a Library channel is neither an approval nor a schedule. Existing discovery approvals are not changed by this slice.

## Runtime prerequisites and evidence

Summaries reuse the durable SQL request ledger and existing account-scoped subscription companion, readiness and capacity checks. The requesting account needs its own paired running Node companion, text-processing opt-in, subscription sign-in and capacity readings. No paid fallback, caption provider, new table, scheduler or worker is added. Existing payload/upload transcripts are supported; automatic public YouTube captions are not available in this slice.

Reuse decisions: [audit](studio-library-reuse.md). Focused validation artifacts for this slice are `/tmp/library-slice-tests.log`, `/tmp/library-slice-types.log` and `/tmp/library-slice-build.log`. These do not establish production companion/OAuth acceptance. No production records, jobs, pairing or schedules were changed.

## Next

Optional bounded latest-video browsing should reuse Discovery and its save tickets. Automatic caption retrieval, autonomous research and suggested channels remain roadmap items. The parent owns updates to the existing Build concept/ledger contract; approved specifications remain immutable and Platform Build feature development is separate.

## Import proxy-origin regression

The import route previously compared the browser's public Origin with Next's internal HTTP origin, rejecting valid imports behind Caddy. It now uses the shared proxy-aware request-origin policy with this request's host/protocol, still requires a well-formed browser Origin and rejects `Sec-Fetch-Site: cross-site`. No global second-app origin is added to the allowlist. Active Location, account, impersonation and transaction fences remain unchanged. The error now explains failed origin verification and suggests reloading Studio.

Route regression tests cover public Substo/Estio origins with internal Next URLs and forwarded headers, missing/malformed/unrelated origins, cross-site requests, and both reported URL forms for video `KD71g4TK6Sg`. Local tests are synthetic and perform no real import or production write. Release integration/build/deployment remains owned by the parent.

## Deployed acceptance — 2026-11-06

Source `b7f5b6ccbc1c18ede5bd61580648da5a92c96ea7`, build `JdPUNcImpHWUj3bSyrix0`, blue/3001. The canonical merge retains all newer platform/business work and includes the proxy-origin correction. Owned migrate-only deploy, health/version, PM2 and soak passed; no pending migrations or rollback. 54 focused tests, strict affected types and real disposable creator/link transactions pass. Both public hosts accept valid browser Origins through to the tenant fence and reject missing/cross-site/unrelated Origins. Signed-in source/channel display and keyboard/mobile detail acceptance passed on existing Substo data; Estio empty Library renders. Real authenticated import/Watch save and companion generation were not submitted as tests. Legacy sources without recorded creators need user refresh/import before Watch appears. No automatic captions, YouTube subscription or monitoring is introduced. See current status for exact acceptance limits and evidence.

Mac video transcription (candidate, not deployed): see [AI workflows](ai-workflows.md#mac-video-transcription-gap-1-candidate). Pasted links and chosen search results can queue local transcription on the Account's paired Mac; automatic captions through the server are still not implemented.

## Archive, delete and search (2026-12-11)

### Archive and delete

Each source and channel has a **…** menu (Library cards and the source page header): **Archive / Unarchive** and **Delete…**.

- **Archive** hides the item from the default Library view and keeps everything. It is the existing `archived` flag saved through the version-checked record save, so it is reversible and every reader that already skips archived sources keeps doing so. **Show archived items** in the Library brings them back into view.
- **Delete** opens a preview dialog (`studio_library_delete_preview`), then moves the item to the existing Studio **Bin** (`/studio/bin`, 30 days, nightly `studio-bin-purge`). The Bin lists a Library item as `library`; deleting through the generic Bin action is rejected so the preview cannot be skipped.
- **Always goes with the item** (cannot be kept alone): slides, saved transcript, summary and notes held on the record, uploaded files, highlights, bookmarks, related-video runs. They are removed by the purge, files first.
- **Keepable, default kept:** *Scripts and content* linked to the source (one checkbox each) and *Knowledge*. Unticking a script moves it to the Bin together with the item (`bin_group` carries the item's id; it is not listed separately and is restored or purged with the item). Kept scripts stay in Content and lose only their link when the item is purged.
- **Knowledge model.** Citations point at saved **excerpts**, which are immutable copies, so approved points survive deletion and show **Source removed** (existing behaviour). Keeping Knowledge is therefore the default and recommended. Unticking it rejects only the points that rest solely on this item (points with another source always stay); restoring the item reverses exactly that. The preview lists the counts and a few of the affected statements. Excerpts are never deleted by this feature; the existing excerpt pruning applies as before.
- **Blocked while processing.** A running transcription, summary or Knowledge intake blocks delete with an explanation instead of racing the worker.
- A deleted item is also marked archived (`payload.archived`) so existing readers skip it; restore removes that mark unless the item was archived before. Re-importing a deleted URL creates a new item.

### Search

Library search covers titles, descriptions, summaries and notes, saved transcripts, slide text and scripts. The address holds the whole search (`?q=…&in=…&type=…&since=…&archived=1`).

- **Index:** `studio.studio_search_docs`, one row per short passage with `record_id`, `scope`, optional `at_seconds` and `slide_index`, a generated `tsvector` (English) with a GIN index, and a `pg_trgm` GIN index on the text. Triggers keep it in step with record edits (title, description, summary, notes, script, transcript) and with slide changes; the migration backfills existing records. Transcript passages keep the time of their first `[hh:mm:ss]` line; slide passages keep the slide index and time.
- **Query:** `studio_search` uses `websearch_to_tsquery` with `ts_rank_cd` (titles weighted above descriptions, then everything else) and `ts_headline` snippets for at most three passages of the top 30 records. When the query has four or more characters, a separate index-backed branch finds near misses with `word_similarity` against an explicit 0.6 threshold (no `SET` of pg_trgm parameters, which Supabase's migration role cannot do in function definitions). Near misses are labelled **close match**. The 0.6 floor catches a typo in a longer word, not a heavily misspelled short one.
- **Scope filter:** Everywhere (default), Titles & descriptions, Transcripts, Slides, Scripts; plus type (videos and posts, channels, scripts), an updated-within date filter and an include-archived switch. Binned items never appear.
- **Opening a hit:** a transcript hit opens the source at that transcript line (`?t=<seconds>`); a slide hit opens that slide (`?slide=<frame>`); a script hit opens the piece.
- No polling is added; search is a normal GET.
- Not indexed in this slice: transcripts attached to uploaded footage, comments and Knowledge points.
- Tests: `scripts/test-studio-library-bin-search.sh` (disposable PostgreSQL 17, every Studio migration, `studio/tests/library-bin-search-assertions.sql`, then policy tests).
