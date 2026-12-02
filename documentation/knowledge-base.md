# Living Knowledge Base

Design decided 2026-12-01 (owner brief + orchestrator design). This page is the contract for every Knowledge Base task. It **extends Studio Knowledge** (`documentation/studio-source-knowledge.md`); it does not add a parallel store. Read `how-the-app-works.md` and `ai-workflows.md` first.

## Goal

A Location keeps an ever-evolving, cited knowledge base about **subjects** it cares about: its own product (e.g. Substo itself), a platform it teaches or is an affiliate for (e.g. GoHighLevel), a market. Background loops watch sources (YouTube channels, websites/docs, changelogs, comments, our own repository docs), extract atomic facts, merge them with what is already known, and either **apply automatically** (when the user opts in for the source) or **ask the owner** ("Would you like to update this? Here is the evidence."). Every agent in the app (script, video, assistant) reads this internal knowledge first, and may go to the internet only when the person allows it.

## Concepts (one backend name each)

| Name | Meaning | Storage |
| --- | --- | --- |
| **Subject** | A root knowledge space, e.g. "GoHighLevel", "Substo". Has a template (lens set) and an optional link as "our business". | root row in `studio_knowledge_topics` (`parent_id IS NULL`, `payload.subject`) |
| **Topic** | A node under a subject, hierarchical (`parent_id`). E.g. GoHighLevel › Snapshots › Gym snapshot. | `studio_knowledge_topics` (+ `parent_id`, `subject_id`) |
| **Lens** | A cross-cutting facet a takeaway is *about*, used to slice the subject: `offer`, `feature`, `pricing`, `how_to`, `problem`, `change`, `result`, `tactic`, `tool`, `audience`, `positioning`, `statistic`. Configurable per subject; defaults from the template. | `studio_knowledge_insights.lens` |
| **Entity** | Who/what a takeaway concerns or comes from: creator, company, product, offer, person. Enables "compare offers across creators". | `studio_knowledge_entities` + `studio_knowledge_insight_entities(role: about/by/competitor_of)`; creators reuse `studio_youtube_channels`/channel records via `channel_record_id` |
| **Takeaway** (insight) | Existing atomic, cited statement (L1). Keeps `kind` (claim, method, example, …) as the epistemic type. Gains `lens`, `subject_id`, validity (`valid_from`, `superseded_by`, status `superseded`), `authority`. | `studio_knowledge_insights` |
| **Watch** | A monitored source with authority and cadence: YouTube channel, web page/site section/sitemap, RSS/changelog, video comments, repository docs. | `studio_knowledge_watches` (+ existing schedule runner) |
| **Authority** | Informational label: `official` (vendor site/docs/changelog), `internal` (our repo/docs, owner notes), `expert` (creators), `community` (comments, forums). It describes a source; it does **not** decide approval. | on watch + evidence |
| **Approval mode** | The **user's** choice per source (owner decision 2026-12-01): `auto` (apply automatically), `ask` (agent proposes, user approves/dismisses; default for every new source). Stored as the watch's tri-state trust (`true` = auto, `false` = ask); new watches never use the inherit/authority default. | `studio_knowledge_watches.trust_auto_apply` |
| **Source suggestion** | A source the Discovery agent found for a subject (platform, URL/handle, why relevant, sample evidence), waiting for the user: Auto / Ask me / Dismiss. Accepting creates a Watch with that mode. Platforms we cannot collect yet (e.g. Facebook groups, X) are still suggested and saved as references, marked "can't watch yet". | `studio_knowledge_source_suggestions` (Phase 7) |
| **Update** | A proposal produced by the Curator against the existing base: `add`, `corroborate`, `revise` (supersede), `contradict`, `retire`. Status `proposed` → `applied`/`dismissed`, or `auto_applied`. Carries evidence and the model's reasoning. | `studio_knowledge_updates` |
| **Brief** | Layered synthesis for a topic or subject (L2–L4). Versioned; marked stale when its takeaways change. | `studio_knowledge_briefs` |

## Layers (progressive summarisation)

Each level cites the level below; the UI zooms in level by level.

- **L4 headline**: one line per topic/subject ("What matters now").
- **L3 summary**: one short paragraph.
- **L2 brief**: expert-level thesis (≈300–800 words, structured by lens) used as agent context. Cites takeaway IDs.
- **L1 takeaways**: atomic cited statements (existing).
- **L0 evidence**: the exact quote/passage, opening the source at the timestamp (existing citation navigation).

Levels are **not** separate agents. One synthesis job regenerates a topic's L2→L3→L4 in a single call when it is stale; staleness propagates up the topic tree deterministically (no model call). Model choice reuses the existing Location AI routing task families in `/settings/ai` (no new settings page):

| Work | Task family | Typical model |
| --- | --- | --- |
| L1 extraction (curated outline v4) | `extraction` | fast |
| Curator (merge/compare/decide updates) | `research` | reasoning model |
| Synthesis (L2–L4) | `summaries` | mid |

## Loops

1. **Watch → collect** (deterministic, cron every 5 min via existing `studio-schedules` dispatcher): due watches enqueue their collector. YouTube channel → existing discovery, then queue `studio.import_knowledge` for new videos (closes today's gap: discovery never reached Knowledge). Web page/docs → `fetch-public-page`, content fingerprint; unchanged pages cost nothing. Repository docs → Mac reads `documentation/**/*.md` + recent git log of a configured checkout; fingerprint per file. Comments → existing Mac `youtube-comments`.
2. **Extract** (existing): curated outline batches over the new evidence → findings.
3. **Curate** (`studio.knowledge_curate`): for each new finding, retrieve candidate existing takeaways in the same subject (Postgres full-text `tsvector` + `pg_trgm`, no paid embeddings), ask the reasoning model for one decision per finding (`add` / `corroborate <id>` / `revise <id>` / `contradict <id>` / `ignore`) plus topic path, lens and entities. Each decision becomes an Update.
4. **Policy** (deterministic, owner decision 2026-12-01): **the user decides per source.** Updates whose evidence all comes from `auto` sources apply automatically (add/corroborate/revise/retire); updates touching any `ask` source are proposed for approval. Contradictions always ask. Manual "Add to subject" from a review asks unless the user chooses Apply now. The authority label only orders and colours evidence; it never approves on its own.
5. **Synthesise** (`studio.knowledge_synthesize`): stale briefs regenerate L2–L4 bottom-up, cheapest first, bounded per run.

Unattended jobs use the shared Location route with `background: true`. Watch extraction and curation try the recorded source authorizer’s paired Mac first. The synthesis sweep uses the Account recorded when the subject was created. Eligible Location-owned connections are the fallback. Paid steps require a saved position in the Location order and available budget.

## Screens (Studio › Knowledge)

- **Subjects** home: each subject as a card with its L4 headline, freshness and an "N updates waiting" badge.
- **Subject page**: L3 summary on top; **lens chips** (Offers, Features, Problems, Changes, Results, Tactics…). Selecting a lens shows a comparison grouped by entity (e.g. Offers: Creator A sells a $97 membership + gym snapshot; Creator B 1:1 coaching…). Topic tree on the side; every card expands L3 → L2 → takeaways → quote → source player.
- **Updates** inbox: one card per proposed update: "New / Changed / Conflicts", before → after, evidence quotes with source and authority, **Apply / Dismiss / Edit then apply**, bulk apply. Each evidence source shows its current approval mode. Owners and admins can choose **Always apply from this source** for a watch. Applied changes appear in a "What changed" timeline, with Undo available for eligible automatic changes.
- **Sources** (watches): per source an approval switch **Apply automatically / Ask me first**, plus cadence, last checked, pause. A **Suggested sources** section on top lists Discovery results grouped by platform with Auto / Ask me / Dismiss. Manual "Add source" stays as a compact action.

## Subject setup agent and source Discovery (Phase 7)

- **Setup conversation** (onboarding of a subject; reuses the existing Studio agent conversation, not a new chat system): the user says what the subject is and why ("I'm a GoHighLevel affiliate and teach it in my membership"). The agent proposes lenses and first topics, runs Discovery, then walks through the found sources asking, per source, *apply automatically, ask me first, or skip*. Business onboarding ends by offering to set up the first subject (usually the Location's own business, marked "our business").
- **Discovery agent** (`studio.knowledge_discover`, task family `research`, Mac web search route used by onboarding research + existing YouTube search): per subject and per platform (YouTube channels, websites/docs/blogs/changelogs, podcasts, communities/forums, Facebook groups/pages, X/Instagram/TikTok handles), finds candidate sources with evidence of relevance and activity; dedupes against existing watches and dismissed suggestions. Runs on demand from setup and on a weekly cadence per subject (bounded number of suggestions per run); the user only sees new suggestions.

Follow `ui-design-principles.md`: existing content first, creation behind compact actions, no idle automation telemetry.

## Consumers

- Agent `search_knowledge` returns layered results: subject/topic L3 first, then cited takeaways, filtered by subject and lens.
- A Location may mark one subject as **our business**; script/idea/video generation and the assistant add its L2 brief (bounded) to the business-profile context.
- **Research scope** on generation: *Internal knowledge only* (default, fast) or *Internal + internet*. Internet runs on the Mac web-search route already used by onboarding; what it finds is saved as evidence and goes through the Curator as Updates, so research enriches the base.

## Example: lenses from a creator video

"This Claude Business Will Make You $1M" yields, among others: `offer` (seven-part "AI employee" system for local businesses), `audience` (high-ticket local services; franchises over independents), `tactic` (ad rules: fifth-grade reading level, call out the market, high-contrast images, sell results), `result` (case studies: electrician agency $4k→$11k/month in 30 days — speaker claim, unverified), `statistic` (62% of calls missed, attributed to "data", unverified), `tool` (Claude, Hemingway, ChatGPT images), `positioning` (CTA: apply for 1:1, agency portfolio sale). Speaker claims stay marked unverified until an official/independent source corroborates them.

## Out of scope for the first release

Paid embeddings/pgvector, Facebook/Discord scraping (needs signed-in Mac browser work), automatic entity resolution across subjects, cross-Location sharing, CRM `LocationKnowledgeEntry` migration (left as is; may later read subject briefs).

## Implementation phases

| Phase | Branch | Migration | Depends on |
| --- | --- | --- | --- |
| 1 Foundation: schema, SQL functions, lib, tests | `feature/knowledge-base` | `20261218100000_studio_knowledge_base` | — |
| 2 Curator loop + policy + discovery→Knowledge | `feature/kb-curator` | `20261218110000_studio_knowledge_curator` | 1 |
| 3 Synthesis layers | `feature/kb-synthesis` | `20261218120000_studio_knowledge_synthesis` | 1, 2 |
| 4 Watches (web/docs/repo/comments) | `feature/kb-watches` | `20261218130000_studio_knowledge_watches` | 1 |
| 5 Screens | `feature/kb-screens` | `20261218135000_studio_knowledge_topic_rename` | 1–4 |
| 6 Consumers: agent, our-business subject, research scope | `feature/kb-consumers` | `20261218140000_studio_knowledge_consumers` | 2, 3 |
| 7 Subject setup agent + source Discovery + per-source approval mode | `feature/kb-discovery` | `20261218150000_studio_knowledge_discovery` (adds `studio_knowledge_source_suggestions`) | 4, 5 |
| 8 Library intake and cited takeaways | `feature/kb-content-knowledge` | `20261218160000_studio_content_knowledge` | 2, 5, 7 |
| 9 In-page subject and record chat | `feature/kb-side-chat` | `20261218170000_studio_knowledge_chat` | 5–8 |
| 11 Review flow: project allowlist, backfill, quick actions, agent triage | `feature/kb-review-flow` | `20261218190000_studio_knowledge_review_flow` | 5–10 |

Phase 1 creates the shared Knowledge Base schema. Later phases add functions and indexes against that foundation. Phase 7 adds the source suggestions table. Phase branches merge into `feature/knowledge-base`, then into `release/studio-go-live` per `release-workflow.md`.

### Phase 1 status

The foundation extends the existing Knowledge tables and command ledger. The migration adds Subjects and hierarchical Topics, indexed candidate retrieval, Entities and their insight links, Updates, Briefs, and Watches. Curator scheduling, synthesis, watch collection, screens and agent consumers follow in later phases.

- Subject roots have depth zero and can have eight levels beneath them. Creating a subject with a unique matching flat topic promotes that topic and keeps its ID and takeaways. Ambiguous historic names keep their existing IDs and explicit selection path. Sibling names are unique in the managed tree. Moves and merges stay within a subject. Resolve colliding child names explicitly before merging. If both topics have a Brief, the destination keeps its text and becomes stale for regeneration.
- Curator evidence refs carry `authority`, optional `watchId`, and either `evidenceId` for saved evidence or `sourceId` and an exact `citation.quote` with existing citation metadata. Phase 2 must supply validated provenance from the intake and pin the candidate's `version` as `target_version` when available. The insert captures the current version when none is supplied. Every apply rechecks the target version. Optional `proposed_kind` preserves the finding kind. The Location idempotency key uniquely identifies a proposal and the existing request ledger records command replays.
- Watch approval defaults to Ask. Legacy null trust and disabled or missing watches also require approval. Auto applies across lenses and authorities when every cited source opts in. Contradictions require `edits.winner` (`target` or `proposed`), retain both approved statements, and record the preferred insight in the decision and review history.
- Undo is available for automatic adds, corroborations and revisions while the affected insight versions still match. It supersedes the newly added insight, restores a revised predecessor, or removes only the evidence inserted by that corroboration. It retains the update history, audits, and created topics and entities. The update keeps its auto-applied status and records `undone_by` and `undone_at`. Each invalidation retains the first `stale_since` and changes the Brief's `updated_at` so synthesis can fence work against intervening edits.

### Phase 2 status

Migration `20261218110000_studio_knowledge_curator` adds the Curator queue commands and completion hooks using existing tables. The hosted `studio.knowledge_curate` job reads the current, completed outline and searches that subject’s approved takeaways with `studio_knowledge_candidates`. It includes up to four candidates per finding, up to 24 existing topic paths, and at most four findings per call under the existing 24,000-byte snapshot limit. The `studio.knowledge-curate.v1` contract returns exactly one decision per finding. `ignore` creates no Update. Quotes and citation offsets come directly from validated extraction evidence. Saved proposals pin the candidate’s version and deduplicate by subject and source finding. Phase 1 applies eligible updates, marks briefs stale and keeps other proposals for owner review. Speaker claims retain their attribution.

`enqueueKnowledgeIntake({ locationId, recordId, subjectId, watchId?, authority }, actor?)` in `lib/studio/knowledge-curator.ts` returns the `studio.import_knowledge` job ID. Use a saved Library reference record with a transcript or description. A trusted watch collector supplies `actor: { db, app, actorId }` from its recorded authorization. SQL checks the current Location membership and verifies that the watch is enabled and matches the subject and authority. The signed-in form without an explicit actor uses conservative `community` authority. Intake is keyed by saved evidence, subject, watch and authority. Metadata-only edits leave existing outlines current.

Import jobs carry `subjectId`, `watchId` when supplied, and `authority` in queue and outline request JSON. They reuse a current completed outline when the saved evidence matches, or start the existing subscription-backed v3 extraction. The last successful batch automatically queues Curator work. Approved-channel YouTube discovery matches enabled `youtube_channel` watches by `target.channelId`. It attaches watch provenance to the existing gated transcription job and queues intake when the transcript is saved. Already-transcribed discoveries can enter intake immediately. On a completed outline, **Add to subject…** queues the same Curator using `community` provenance and leaves proposals for review. A Location owner or admin can choose **Apply now** to approve eligible decisions from that request. Contradictions always wait for review.

The Location `research` route uses the authorizing Account’s own ready Codex or Claude subscription where eligible. The Mac needs `studio-companion-21` and `knowledgeCuratorVersion: 1`. Configured paid fallback uses the existing fixed Studio OpenAI adapter with the Location cap and per-batch reservation. See [AI workflows](ai-workflows.md#knowledge-curator).

### Phase 3 status

The `studio-schedules` cron checks up to 25 Locations and queues up to five eligible topics per Location. It starts with the deepest topics and waits for stale children before synthesizing their parent. A topic or subject root gets a Brief on first use when it has takeaways or citable child layers.

- `studio.knowledge_synthesize` uses `studio.knowledge-synthesize.v1` for one structured generation. It writes one headline of up to 120 characters, one summary of up to 600 characters, and a lens-organized Markdown brief. Each brief sentence cites the IDs of its input takeaways. A parent can also cite current takeaway IDs supplied with its child layers. Sparse evidence can produce a shorter brief.
- The snapshot prefers takeaways with evidence from auto-applied updates, then ranks by independent source count, total evidence count and recency. Bounds include 48 direct takeaways, 1,000 characters per statement, six entity names per takeaway, 16 children and 16 cited IDs per child. Independent byte limits can reduce those counts. The saved generation metadata records included and omitted coverage. Speaker claims retain their unverified flag when no official or internal evidence confirms them.
- Queue deduplication uses the Location, topic, brief version and exact `updated_at`. Completion saves the brief atomically with the job lease. An intervening invalidation or pin marks the job `staleAtCompletion` and preserves the current brief. A completed child invalidates its ancestors when its headline, summary or citation set changes. A topic that loses its last citable input clears its generated layers without calling a model. An uncertain or failed generation can be retried through an explicit refresh or a new input revision.
- The operation uses the Location's `summaries` task family. The sweep tries the recorded subject authorizer’s ready paired Mac first, then Location-hosted ChatGPT or an ordered Location OpenAI key with budget. Subjects without a current recorded authorizer use only Location connections. A refresh can use the requesting Account's ready paired Mac. Companion `studio-companion-22` reports `knowledgeSynthesisVersion: 1` and uses the existing `studio.text_run` lease. Cloud starts can fall back across eligible hosted routes, and a Mac capacity wait can advance to an eligible hosted route before generation.

Server APIs in `lib/studio/knowledge-synthesis.ts`

- `getTopicLayers(locationId, topicId): Promise<TopicLayers | null>` reads `{ headline, summary, brief, citedInsights, stale, generatedAt, model, pinned, coverage }`. `citedInsights` is an array of takeaway IDs. `generatedAt` and `coverage` come from the completed generation. The caller needs access to the Location.
- `requestSynthesis(locationId, requestId, topicId): Promise<SynthesisRequestResult>` returns `queued` or `already_queued` with a job ID, or `pinned`, `empty`, `waiting_for_children` or `route_unavailable`. Replaying an accepted request ID returns the same result.
- `editTopicBrief(locationId, requestId, topicId, layers): Promise<{ topicId; pinned }>` lets a Location owner or admin save and pin `{ headline, summary, brief }`. Passing `null` unpins the layers and marks the topic stale. Existing owner text stays visible while regeneration is pending.


### Phase 4 status

The existing five-minute `studio-schedules` cron claims up to 25 due watches. The hosted worker checks each source under a lease, records the latest result and applies backoff on failures. A new source defaults to **Ask me first**. Owners and admins can switch each source to **Apply automatically**, independently of its authority label. The Sources screen also shows cadence, last check, next check, errors and Pause / Run now. Phase 7 owns the **Suggested sources** slot.

- A YouTube channel watch uses the existing approved-channel discovery job and Phase 2’s transcript intake hook. The account that authorized the watch supplies the YouTube connection. A comments watch collects up to 25 top-level comments per video using the authorizer’s paired Mac and existing Source Details handler. Channel-level comment watches cover the three latest returned videos per check.
- Web pages and RSS/Atom entries use the public-page fetcher and respect robots rules and crawl delays. Web sections rotate through up to 25 same-origin pages per check within the configured path prefix, with up to 200 pages tracked per watch. Changed text updates the Library record, advances its version and carries a bounded diff into intake. Unchanged fingerprints skip intake.
- Repository watches collect committed Markdown at `HEAD` with a bounded Git history summary scoped to changed paths. The default globs are `documentation/**/*.md` and `README.md`. The paired Mac must list absolute checkout roots in the local `repositories.json` in its Studio Companion configuration directory, or set `STUDIO_KNOWLEDGE_REPOSITORIES` to a JSON array of absolute paths for a foreground run. The companion reports `knowledgeRepositoryVersion: 1` and `knowledgeRepositoryReady` and requires processing to be on. On the Mac default profile, the file is `~/Library/Application Support/Estio/StudioCompanion/repositories.json`.
- Watch intake uses the recorded source authorizer for the existing extraction and Curator routes. Eligible personal steps come first. The Location’s ordered and budgeted OpenAI step can serve as fallback. Synthesis uses the recorded subject authorizer and its own Location fallback. Companion build `studio-companion-23` retains the Phase 2 and 3 capability flags.

The commands in `lib/studio/knowledge-watches.ts` return `Promise<{ id: string }>`. All take a Location and a request containing `subjectId` and `requestId`. Create takes the watch configuration. Update takes `watchId` and either that configuration or `trustAutoApply` alone. Set enabled takes `watchId` and `enabled`. Delete and Run now take `watchId`. `SourcesSummary({ locationId, subjectId })` is available for the subject page.

### Phase 5 status

Both apps share the Studio Knowledge routes. `/studio/knowledge` opens on Subjects with headlines, freshness, lens counts and pending update links. **New subject** starts with a platform, product, market or blank template. **All takeaways** opens the existing review list, and existing takeaway, extraction and filtered list URLs still resolve.

- A subject at `/studio/knowledge/subjects/[subjectId]` reads its selected topic’s Synthesis layers. The brief opens inline and citation chips link to the cited takeaway and its evidence. Lens views group takeaways by entity and show evidence, authority and unverified speaker claims. The topic tree opens in a sheet on mobile, with rename, move and merge in the topic menu. Owners and admins can set the business subject or pin and unpin a brief. The embedded Sources summary links to Phase 4’s source settings.
- `/studio/knowledge/updates` groups proposals into New, Changed and Conflicts and accepts a subject filter. Evidence shows the source’s current approval setting. **Always apply from this source** changes future approval for the watch. Existing proposals can still be applied or dismissed individually. A contradiction requires a preferred statement. **What changed** lists manual and automatic applications and shows when an update can be undone.
- Mutations use active-Location server actions and the existing request ledger. The topic rename migration adds a command that keeps the topic ID, enforces sibling name uniqueness and marks affected layers stale.

### Phase 6 status

The creation assistant reads layered, Location-scoped Knowledge under `studio.agent.v5`. `search_knowledge` accepts a query and optional subject UUID and lens. Up to two matching L4 headlines and L3 summaries precede up to six approved, current, cited takeaways with lens, entities, authority and an unverified flag. Retrieval uses English full-text and trigram matching. `read_topic_brief` reads L2 with takeaway IDs and an optional continuation offset. Observations fit 4,400 bytes. Existing v1–v4 jobs keep their pinned contracts.

Idea review, script briefs, staged creation, the creation assistant and Make video use the marked **our business** subject after Business profile facts when there is a saved brief. They receive the L3 summary and up to 2,500 characters of L2 with plain takeaway IDs. Tight text snapshots may omit the excerpt. Prompt versions are `studio.idea-review.v3`, `studio.script-brief.v3`, `studio.creation.v2`, `studio.agent.v5` and Make video brief v2. Idea review, script briefs, staged creation and Make video use their previous prompt when no Knowledge context or web research was supplied.

**Use internet research** is off by default in the assistant composer, script brief form and Make video. Opt-in uses only the requesting Account’s ready Mac with `studio-companion-24` and `knowledgeWebResearchVersion: 1`. The Mac reads internal context before looking up gaps. It returns up to four cited URLs, titles and quotes. Studio saves those sources with the completed job and, when it can match a subject or use the marked business subject, queues the existing Knowledge intake. Curator Updates from this evidence always require approval. If there is no relevant subject, the sources are still available on the completed result. See [AI workflows](ai-workflows.md#knowledge-consumers).

### Phase 7 status

**Set up with the agent** opens the existing Studio chat for the subject the user named. The agent asks what to track and why, then proposes a goal, lenses and first topics. **Use plan and find sources** saves the plan and requests Discovery. **Undo** restores the prior goal and lenses and removes only topics created by that plan that are still unchanged and unused. Pasted public links enter the same suggestion review. Business onboarding offers this flow with the Location name filled in for its **our business** subject.

**Sources** groups new suggestions by platform and shows relevance, sample evidence, and whether Studio can watch the source. **Auto** and **Ask me** use the existing watch command. **Save as reference** keeps a source that Studio cannot collect. **Dismiss** keeps its normalized key so the same source does not return. Setup presents these choices one source at a time. Discovery only proposes sources. The user decides the approval mode individually.

**Find more sources** uses `studio.knowledge_discover` with `studio.knowledge-discover.v1` on a ready paired Mac. Weekly Discovery is on by default and can be changed in **Subject options**. The five-minute cron admits at most 25 due subjects per dispatch and advances each admitted subject by seven days. It uses the subject creator or the Account that last set the weekly preference. Sources without a collector remain eligible as references. YouTube suggestions use public web search and need a canonical channel ID to become watches.

The Location-scoped commands in `lib/studio/knowledge-discovery.ts` are `requestKnowledgeDiscovery`, `decideKnowledgeSuggestion`, `setWeeklyKnowledgeDiscovery`, `recordPastedKnowledgeSources`, and `applyKnowledgeSetup`. Migration `20261218150000_studio_knowledge_discovery` adds the suggestion ledger and weekly subject preferences. See [AI workflows](ai-workflows.md#knowledge-subject-setup-and-source-discovery) for admission, transport and model output.

### Phase 8 status

A Library record with a saved transcript or description has **Add to subject…** in its Knowledge header. Choose a subject or create one with an existing template. Studio queues the record through `enqueueKnowledgeIntake` as manual community evidence. The Curator proposes changes for approval. **Feeds into** shows queued or running work, links to the subject’s proposed updates, and identifies records cited by current approved takeaways. The subject page shows the same relationship under **Contributing records**, with links back to each Library record.

The Knowledge tab opens takeaways by topic path. Statements precede a small basis badge and collapsed evidence. A timed YouTube citation can play the cited units in place. **Jump to passage** opens the saved evidence. Earlier reviews are available under **Extraction history**. Legacy attribution prefixes are removed in the reading view. Saved statements and review history keep their original wording.

Fresh curated extraction uses `studio.knowledge-extract.v4`. The uncurated outline uses `studio.knowledge-extract.v5`. Both ask for concise, standalone statements with provenance conveyed by the source and basis. The Curator remains on `studio.knowledge-curate.v1`, which returns classifications and preserves the supplied finding statement and citation.

A **proof** quotes up to 600 exact characters from one unit. An **explanation** can quote up to 2,000 characters, including an exact span across consecutive speech units within the batch. Interleaved OCR stays separate. Both endpoint anchors must match the saved text exactly and be unique within their respective units. Timed ranges are capped at 90 seconds and playback starts and ends at unit boundaries. The companion and database validate the citation, and applied evidence and Curator proposals retain the reconstructed passage and timing.

The migration adds a version marker to the existing outline table. Earlier outlines, pending jobs and their batch retries use the original prompt contracts. **Re-extract knowledge** is available on the Library record for earlier outlines and changed evidence. New Mac extraction requires `studio-companion-26`, which advertises `knowledgeEvidenceVersion: 2`. [AI workflows](ai-workflows.md#knowledge-passage-extraction)


### Phase 9 status

**Knowledge chat** docks beside the subject or Library record on desktop and opens in a bottom sheet on mobile. Closing it preserves the composer and conversation. Subject turns and Library model runs reopen for the same Account, Location and page context. **Set up with the agent** creates the subject and opens its page with the chat shown. Setup lives on the subject page.

- A subject plan shows its proposed goal, lenses and topics with **Use plan and find sources** and **Undo**. Pasted links and Discovery results enter the same source review with **Apply automatically**, **Ask me first**, **Save as reference** where supported, or **Skip**. The subject refreshes topics, sources and the update count after commands succeed. Subject chat answers from approved Knowledge and links cited takeaways. Pending update cards keep the existing evidence, approval and conflict decisions. An admin can review a proposed headline, summary or brief rewrite for the subject root and save it through **Save and pin**.
- A Library chat answer can open a saved quote in the Knowledge tab. When the quote matches a Phase 8 cited span, Studio opens that span and plays its bounded YouTube clip. A current timed quote without a matching extraction span uses the saved passage timing. The record's extraction and review remain visible next to the dock. **Record actions** exposes subject intake, extraction and private Keep/Skip controls. Drafting still uses the source workspace's explicit review and creation actions.
- Subject chat uses `studio.agent.v6` on the existing Studio agent route. The server scopes `search_knowledge` and `read_topic_brief` to the subject. Discovery, extraction, approval and brief edits use their existing commands and routing. Earlier turns keep their prompt versions. Mac subject chat requires `studio-companion-27` with `knowledgeChatVersion: 1`. Record chat uses the existing Source Assistant prompt and fixed source scope. [AI workflows](ai-workflows.md#knowledge-chat-on-subjects-and-library-records)

Local verification covers the PostgreSQL 17 Knowledge Base and AI routing suites, prompt capture with a stub CLI, and Chromium fixtures of the open and collapsed desktop dock, the mobile sheet and the cited clip. The fixtures use saved sample data and a stub embedded player.

### Phase 10 status

**Coding conversations** is a seventh watch type, `agent_conversations`, on the existing watch, Curator and Updates pipeline. It runs only on the authorizer's paired Mac and reads an allowlisted project checkout (the `repository_docs` allowlist) plus its worktrees. A transcript belongs to the project when its working directory is the checkout or lives under it.

- **Sources read.** Claude Code (`~/.claude/projects/*/*.jsonl`), Codex (`~/.codex/sessions` and archived sessions, matched on the `session_meta` cwd) and T3 Code (`~/.t3/userdata/statev2.sqlite`, opened read-only from an immutable snapshot). T3 became a first-class source in Phase 12 (see below): the companion reports `knowledgeT3Conversations` (`readable` or `unavailable`) so Studio can show an unreadable schema.
- **What is kept.** User messages, assistant final text and short summaries of requested commits and changed file paths. Tool output, file contents and images are dropped. Each run is size-capped and resumes from per-file and per-thread positions, so only new turns are read.
- **Privacy before upload.** The companion redacts API keys, tokens, JWTs, private keys, connection strings, `.env` values, passwords, emails and phone numbers, drops code blocks and pasted agent wrappers, and never reads credential files. Tests plant secrets in all three formats.
- **Curation.** Batches use `studio.knowledge-conversations.v1` with five lenses: Decisions, How it works, Progress and changes, Open items and Owner voice (verbatim quotes). Later decisions supersede earlier ones through the existing revise path. Evidence names the conversation and timestamp, never file contents. The default approval mode is **ask**.
- **Public page draft.** A subject action **Draft public page** builds a headline, problem, three to five how-it-works steps, benefits in the owner's voice and an FAQ from approved takeaways only. It saves a draft variant for the owner to edit and is never published automatically.
- **Setup.** The subject Sources screen has a **Coding conversations** source: checkout, agents, backfill window and schedule. Knowledge chat can add it when asked.
- **Versions.** Companion `studio-companion-28` (now 29, see Phase 11) reports `knowledgeConversationsVersion: 1`. Migration `20261218180000_studio_knowledge_conversations` is migrate-only safe.

Local run on this project's real transcripts (read-only, last 30 days, nothing uploaded): 482 turns, about 0.5 MB and 556 redactions over 40 capped batches. Stats and a redacted sample batch are in `coverage/kb-agent-conversations/`.

### Phase 11 status

Branch `feature/kb-review-flow`. Migration `20261218190000_studio_knowledge_review_flow` (time-stamped after the 185000 hotfix; the command function is rebuilt from the 185000 version). Follow-up migration `20261218191000_studio_knowledge_triage_mac`. Companion `studio-companion-30` reports `knowledgeRepositoryManageVersion`, `knowledgeConversationBackfillVersion`, `knowledgeProjectCandidates` and `knowledgeTriageVersion`.

- **A. Project allowlist.** The companion discovers Git main-worktree roots in `~/Projects`, `~/Developer`, `~/code`, `~/src`, home, and the working directories seen in Claude Code and Codex transcripts. It reports path, name and last activity (bounded scan, at most 30 candidates). The Add source dialog lists allowed checkouts and candidates under **Allow another project on this Mac**. Allow and Remove send a `save_config` device command restricted to the paired Mac's owner/authorizer; the companion writes `repositories.json` atomically (mode 600, at most 20). The dialog has empty, offline and updating states. The Mac applies the change on its next heartbeat, so feedback can lag up to about a minute.
- **B. Backfill.** Default **Everything (from the first conversation)**, plus 7, 30 and 90 days. Large backfills run oldest first in bounded batches with progress such as "142 of 480 turns read". **Quick test** (source card, and in the dialog after saving) reads the newest conversation (about 20 turns) and never moves the backfill cursor or positions; it is refused while a run holds the lease (KW007).
- **C. Quick actions.** Every takeaway row on the Library Knowledge tab shows Keep, Skip, Discuss (sparkle icon, opens the docked chat) and Comment (note icon, saves the owner's own note) with visible short labels on desktop and icons only on mobile, with tooltips, aria-labels, keyboard focus, 44px mobile targets, a pressed state and undo. Discuss opens the docked chat.
- **D. Agent triage.** Preferences (rules in plain words) are stored per subject or per Location and can be viewed, edited and removed. The agent keeps or skips with a one-line reason, labelled "by agent" and reversible. Filters: Kept by agent, Skipped by agent, Needs you, Kept by me. **Confirm agent decisions** converts the filtered view into the owner's own decisions. Agent decisions only sort: they never approve into a subject, in any approval mode. Prompt `studio.knowledge-triage.v1` (preferences interpreter `studio.knowledge-triage-rules.v1`). The run follows the Location's Research route: the owner's paired Mac subscription first when the order says so (device job `studio.knowledge_triage`, modelled on Discovery, validated in SQL, recommendations only), otherwise a hosted connection. With preferences saved, new takeaways and proposed updates are sorted automatically when the owner opens them (paired Mac or hosted Location ChatGPT only, never a paid API key, one attempt per identical request). The Updates inbox has the same Kept by agent / Skipped by agent / Needs you filters, the agent's reason and an undo, plus a Sort updates button. The Knowledge chat can propose preferences as a card (raw JSON `{"reviewPreferences":[...]}` in the Concept slot) that the owner saves with **Save as review preference**; the panel stays.
- **E. Toggle audit.** Set-state controls across Knowledge and Studio were checked for showing the next action. Fixed: **Mark as our business** now becomes **Unmark as our business**; source Pause/Resume and switch labels name the action; weekly discovery is state-aware; Keep/Skip rows show the pressed state with undo. No migration was needed for this.
- **F. Analysis route.** The Add/Edit source dialog, source card, Knowledge chat panel, Library record chat and Quick test show the resolved route in plain words (for example "Analysed by: Codex on your paired Mac (Research in AI settings)") with a **Change** link to AI settings (anchors `#ai-task-research` and `#ai-task-text`, added to the Models per task list) and a warning when no route is ready.

Not done (all closed in Phase 12): the chat agent prompt `studio.agent.v6` was extended in place for review-preference proposals rather than bumped; the Quick test skips T3 Code; `more` batches keep the 5-minute spacing; auto-triage runs when the owner opens a review or the Updates inbox, not from a background sweep; the Mac processes 20 items per run and the page repeats up to four rounds.

Fixture screenshots are in `coverage/kb-review-flow/` (desktop and mobile).

### Phase 12 status

Branch `feature/kb-finish`. Migration `20261218200000_studio_knowledge_background_triage` (new sweep table and functions, the watch-check function replaced in place, and the v7 stamping functions; migrate-only safe). Companion `studio-companion-31` adds `knowledgeT3Version: 1` (the T3 probe is also repeated every five minutes, so installing or updating T3 Code needs no companion restart).

- **T3 Code is first-class.** The collector opens `~/.t3/userdata/statev2.sqlite` read-only and live (`mode=ro`, so the write-ahead log is read; an immutable open is only a fallback). A thread belongs to the project when its worktree path is the checkout or a Git-registered worktree, when its T3 project root is the checkout, or when it lives under `~/.t3/worktrees/<Project>/` (this covers worktrees already deleted from Git). Kept: the owner's messages, each completed run's final assistant text, and the first message of an agent-launched or delegated thread as context. Sub-agent child threads (`lineage.parentThreadId`) are included and labelled `[Sub-agent task brief …]` and `[Sub-agent result]`; briefs are stored as assistant turns, so they can never be quoted as the owner's voice. Notifications, delegated completions, inter-thread chatter, scheduled-task and workflow messages, streaming messages and unfinished runs are dropped. Cursors are per thread (`updated|rowid`; real message IDs reach 534 characters, so the row ID orders ties). The same redaction runs before upload. Quick test now includes T3 and picks whichever agent's conversation is newest. The T3 checkbox is on by default and the "Local snapshot" caveat is gone; if the schema cannot be read the capability is `unavailable`, the source card shows "Database unreadable on this Mac" and a run reports that Claude Code and Codex were still collected. Tests use fixture databases with the real column layout and no real content.
- **Background triage.** `dispatchKnowledgeTriage` runs from the `studio-schedules` cron after Discovery. SQL (`studio_due_knowledge_triage`) lists scopes with saved preferences and undecided items: the Updates inbox (proposed, non-contradict updates without an agent decision) and recent reviews (14 days). Each scope runs under its recorded actor (the person who last saved preferences, or the review's owner) on the background route: the paired Mac first, otherwise hosted Location ChatGPT, never a paid API key, one attempt per identical request. It loops in batches until a round sorts nothing or the 15 second budget ends; the next sweep continues. Empty scopes rest six hours, unroutable or failed scopes back off 15 to 60 minutes, and a changed preference makes every scope due again. The page-open trigger is now one nudge batch with a note that the rest continues in the background. Mac jobs are one per scope per sweep (20 items each), so a large backlog on the Mac finishes over several sweeps; hosted ChatGPT clears it within a sweep.
- **Faster backfill.** While a backlog remains (`more`), finishing a check queues the next one 45 seconds later with a fresh token, so one watch has one check in flight. Errors keep the 5-minute exponential backoff, and the sweep still recovers a lost chain. The source card shows "2480 of 4120 turns read · about 16 min left", from the rate since `startedAt` (recorded by the server).
- **Prompt `studio.agent.v7`.** New subject chat turns are stamped v7 (v6 plus review-preference proposals). v6 turns keep their frozen instructions and cannot carry a review-preference card. Prompt-capture tests cover v7 and v6 replays, triage (rules, items, no tools) and coding-conversation curation (Owner voice from User turns only, untrusted data).
- **End-to-end walk-through (code).** Add Coding conversations (all three agents on) → Quick test (newest conversation from any agent, never moves the backfill) → takeaways land in the review and the Updates inbox → the agent sorts them in the background (Kept by agent, Skipped by agent, Needs you) → the owner approves (agent decisions never approve) → stale briefs regenerate on the sweep or with Refresh summary → **Draft public page** builds from approved takeaways. No further code gaps were found in this path; live-Mac steps (pairing, allowlisting the checkout, a ready Codex or Claude login) still need the owner.

Local run on this Mac's real data (read-only, full history, nothing uploaded; stats only, in `coverage/kb-finish/stats.json`): Claude Code 2,221 turns, 1.37 MB, 1,646 redactions; Codex 197 turns, 0.23 MB, 250 redactions; T3 Code 1,851 turns from 137 conversations (405 sub-agent turns), 1.48 MB, 719 redactions. Screenshots are in `coverage/kb-finish/`.

Not done: Mac triage still sorts one 20-item batch per scope per sweep; the owner's live Mac and a real T3 install were verified read-only but no upload or live extraction was run here.

### Sources UX

The Sources page puts monitored sources first and keeps long checkouts and URLs within their cards. The Add/Edit dialog scrolls its fields and keeps **Save source** visible. Suggested sources show the chosen approval mode before adding the source.

Saving a new source closes the dialog and focuses the highlighted card. Coding conversations offers **Run quick test**. The card refreshes during checks and shows queued or running status, backfill progress, and a proposal count linking to the subject’s Updates inbox. Local fixture screenshots are in `coverage/kb-sources-ux/`.

### Phase 13 status

**Code and commits** adds the `code_changes` watch on `feature/kb-living-code`, based on release `5a5f18bc`. Migration `20261218210000_studio_living_code` adds lease-fenced code-map and commit storage and extends the existing watch, intake, Curator, and agent commands. Companion `studio-companion-32` reports `knowledgeCodeVersion: 1` and uses the existing paired-Mac repository queue and project allowlist.

- Add a checkout, branch (default `release/studio-go-live`), schedule, and either the whole history or a recent commit count. The companion reads Git objects at the named local ref or its locally available origin ref. It runs read-only and uses neither network access nor AI. A normal check pins a snapshot across batches and advances its commit cursor after the map and change stream finish. Quick test checks the latest 20 commits and curates one bounded page batch while preserving the scheduled cursor. Sources shows the Research route, progress, and last completed verification. All watch cards use **Approval** with **Ask me first** and **Apply automatically**.
- The TypeScript compiler API maps Next.js routes, actions, imports, signatures, observed calls, jobs and handlers. SQL definitions, AI workflows and prompts, environment and setting names, and open markers augment the map. Phase 10 redaction filters committed evidence and diffs before transport. Each page keeps bounded recent history. Commit intake links existing redacted coding-conversation evidence by time and revision, or by checkout, branch and changed paths. Older conversations without branch metadata can match by an explicitly mentioned revision.
- `studio.knowledge-code.v1` uses Research with the authorizing Account’s paired Mac first. Extractions, proposals, approval and synthesis reuse Studio Knowledge. Approved takeaways retain the revision and path/blob/line anchors. A changed anchor marks the takeaway **Stale: code changed**, invalidates its brief and sends the new map through extraction and Curator re-verification. Corroboration restores verification and revision supersedes the older takeaway. Unchanged anchors carry forward to the new revision. Claims without sufficient current evidence remain visibly stale and stay out of current code context. Repository docs carry an **Unverified by code** label as optional evidence.
- Subjects with a code source show a route tree, L4–L2 layers, L1 takeaways, implementation and history. Subject chat uses `studio.agent.v8` with `read_page_knowledge(route)` scoped to its Location and subject. New turns on subjects without a code watch keep v7. The authenticated context endpoint is `GET /api/studio/knowledge/context?route=/studio/knowledge`. Use `npx tsx scripts/knowledge-context.ts /studio/knowledge` with a signed-in Studio Cookie header in `STUDIO_KNOWLEDGE_SESSION` and, when needed, `STUDIO_KNOWLEDGE_ORIGIN` for the relevant Studio origin.

Read-only release run at `5a5f18bc` processed 158 page files, 215 API route files, 371 unique features, 2,102 commits, and 3,521 mapped signatures. The collector emitted 8,188,680 bytes and counted 599 redactions over 148 batches. Only aggregate stats and a names-and-paths sample for `/studio/knowledge` are saved in `coverage/kb-living-code/`.

Verification uses disposable PostgreSQL 17 through `scripts/test-studio-knowledge-base.sh` and `scripts/test-studio-ai-routing.sh`, including source creation, run and quick test, device result, commit persistence, stale evidence, and re-verification assertions. Thirty focused TypeScript tests passed, covering route groups and intercepts, tracked refs, cursors, anchors, redaction, and prompt capture. The full type check reported zero diagnostics in touched files and 399 elsewhere. Chromium fixtures at 1180×840 and 390×844 cover the dialog, keyboard focus, close on save, approval, route tree and freshness, plus CLI output against a local fixture endpoint. Live paired-Mac upload, signed-in browser/API acceptance and live model curation remain unverified. The branch is committed locally and held for review.
