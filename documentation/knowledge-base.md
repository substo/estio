# Living Knowledge Base

Design decided 2026-12-01 (owner brief + orchestrator design). This page is the contract for every Knowledge Base task. It **extends Studio Knowledge** (`documentation/studio-source-knowledge.md`); it does not add a parallel store. Read `how-the-app-works.md` and `ai-workflows.md` first.

## Goal

A Location keeps an ever-evolving, cited knowledge base about **subjects** it cares about: its own product (e.g. Substo itself), a platform it teaches or is an affiliate for (e.g. GoHighLevel), a market. Background loops watch sources (YouTube channels, websites/docs, changelogs, comments, our own repository docs), extract atomic facts, merge them with what is already known, and either **apply automatically** (high-authority sources) or **ask the owner** ("Would you like to update this? Here is the evidence."). Every agent in the app (script, video, assistant) reads this internal knowledge first, and may go to the internet only when the person allows it.

## Concepts (one backend name each)

| Name | Meaning | Storage |
| --- | --- | --- |
| **Subject** | A root knowledge space, e.g. "GoHighLevel", "Substo". Has a template (lens set) and an optional link as "our business". | root row in `studio_knowledge_topics` (`parent_id IS NULL`, `payload.subject`) |
| **Topic** | A node under a subject, hierarchical (`parent_id`). E.g. GoHighLevel › Snapshots › Gym snapshot. | `studio_knowledge_topics` (+ `parent_id`, `subject_id`) |
| **Lens** | A cross-cutting facet a takeaway is *about*, used to slice the subject: `offer`, `feature`, `pricing`, `how_to`, `problem`, `change`, `result`, `tactic`, `tool`, `audience`, `positioning`, `statistic`. Configurable per subject; defaults from the template. | `studio_knowledge_insights.lens` |
| **Entity** | Who/what a takeaway concerns or comes from: creator, company, product, offer, person. Enables "compare offers across creators". | `studio_knowledge_entities` + `studio_knowledge_insight_entities(role: about/by/competitor_of)`; creators reuse `studio_youtube_channels`/channel records via `channel_record_id` |
| **Takeaway** (insight) | Existing atomic, cited statement (L1). Keeps `kind` (claim, method, example, …) as the epistemic type. Gains `lens`, `subject_id`, validity (`valid_from`, `superseded_by`, status `superseded`), `authority`. | `studio_knowledge_insights` |
| **Watch** | A monitored source with authority and cadence: YouTube channel, web page/site section/sitemap, RSS/changelog, video comments, repository docs. | `studio_knowledge_watches` (+ existing schedule runner) |
| **Authority** | `official` (vendor site/docs/changelog), `internal` (our repo/docs, owner notes), `expert` (creators), `community` (comments, forums). | on watch + evidence |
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
| L1 extraction (existing outline v3) | `extraction` | fast |
| Curator (merge/compare/decide updates) | `research` | reasoning model |
| Synthesis (L2–L4) | `summaries` | mid |

## Loops

1. **Watch → collect** (deterministic, cron every 5 min via existing `studio-schedules` dispatcher): due watches enqueue their collector. YouTube channel → existing discovery, then queue `studio.import_knowledge` for new videos (closes today's gap: discovery never reached Knowledge). Web page/docs → `fetch-public-page`, content fingerprint; unchanged pages cost nothing. Repository docs → Mac reads `documentation/**/*.md` + recent git log of a configured checkout; fingerprint per file. Comments → existing Mac `youtube-comments`.
2. **Extract** (existing): outline v3 batches over the new evidence → findings.
3. **Curate** (`studio.knowledge_curate`): for each new finding, retrieve candidate existing takeaways in the same subject (Postgres full-text `tsvector` + `pg_trgm`, no paid embeddings), ask the reasoning model for one decision per finding (`add` / `corroborate <id>` / `revise <id>` / `contradict <id>` / `ignore`) plus topic path, lens and entities. Each decision becomes an Update.
4. **Policy** (deterministic): auto-apply when every evidence item is `official` or `internal` AND the decision is `add`/`corroborate`/`revise` on a factual lens (feature, pricing, change, how_to, statistic). Everything else (contradictions, community/expert claims, offers, opinions) waits for the owner. Owner can raise/lower per watch ("trust this source"). Corroborate from any source auto-applies (it only adds evidence).
5. **Synthesise** (`studio.knowledge_synthesize`): stale briefs regenerate L2–L4 bottom-up, cheapest first, bounded per run.

Unattended jobs use `resolveLocationAiRoute({ background: true })`; Mac subscription first per the core principle, paid steps only if in the Location chain and under its cap. No new provider paths.

## Screens (Studio › Knowledge)

- **Subjects** home: each subject as a card with its L4 headline, freshness and an "N updates waiting" badge.
- **Subject page**: L3 summary on top; **lens chips** (Offers, Features, Problems, Changes, Results, Tactics…). Selecting a lens shows a comparison grouped by entity (e.g. Offers: Creator A sells a $97 membership + gym snapshot; Creator B 1:1 coaching…). Topic tree on the side; every card expands L3 → L2 → takeaways → quote → source player.
- **Updates** inbox: one card per proposed update: "New / Changed / Conflicts", before → after, evidence quotes with source and authority, **Apply / Dismiss / Edit then apply**, bulk apply. Auto-applied changes appear in a "What changed" timeline with Undo.
- **Sources** (watches): add YouTube channel, website/docs URL, repository, comments; authority and cadence; last checked; pause.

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
| 1 Foundation: schema, SQL functions, lib, tests | `feature/knowledge-base` | `20261217100000_studio_knowledge_base` | — |
| 2 Curator loop + policy + discovery→Knowledge | `feature/kb-curator` | `20261217110000_studio_knowledge_curator` | 1 |
| 3 Synthesis layers | `feature/kb-synthesis` | `20261217120000_studio_knowledge_synthesis` | 1 |
| 4 Watches (web/docs/repo/comments) | `feature/kb-watches` | `20261217130000_studio_knowledge_watches` | 1 |
| 5 Screens | `feature/kb-screens` | none | 1 (reads 2–4 contracts) |
| 6 Consumers: agent, our-business subject, research scope | `feature/kb-consumers` | `20261217140000_studio_knowledge_consumers` | 2, 3 |

Phase 1 creates **all** tables and columns named above, so later phases add only functions/indexes and never conflict on schema. Phase branches merge into `feature/knowledge-base`, then into `release/studio-go-live` per `release-workflow.md`.

### Phase 1 status

The foundation extends the existing Knowledge tables and command ledger. The migration adds Subjects and hierarchical Topics, indexed candidate retrieval, Entities and their insight links, Updates, Briefs, and Watches. Curator scheduling, synthesis, watch collection, screens and agent consumers follow in later phases.

- Subject roots have depth zero and can have eight levels beneath them. Creating a subject with a unique matching flat topic promotes that topic and keeps its ID and takeaways. Ambiguous historic names keep their existing IDs and explicit selection path. Sibling names are unique in the managed tree. Moves and merges stay within a subject. Resolve colliding child names explicitly before merging. If both topics have a Brief, the destination keeps its text and becomes stale for regeneration.
- Curator evidence refs carry `authority`, optional `watchId`, and either `evidenceId` for saved evidence or `sourceId` and an exact `citation.quote` with existing citation metadata. Phase 2 must supply validated provenance from the intake and pin the candidate's `version` as `target_version` when available. The insert captures the current version when none is supplied. Every apply rechecks the target version. Optional `proposed_kind` preserves the finding kind. The Location idempotency key uniquely identifies a proposal and the existing request ledger records command replays.
- Watch trust is tri-state. Inherit uses the authority defaults, true raises that watch's authority for eligible factual adds/revisions, and false sends its updates to the owner, including corroboration. Disabled, missing or reclassified referenced watches also require owner review. Without a watch override, corroboration can auto-apply on any lens and authority. Contradictions require `edits.winner` (`target` or `proposed`), retain both approved statements, and record the preferred insight in the decision and review history.
- Undo is available for automatic adds, corroborations and revisions while the affected insight versions still match. It supersedes the newly added insight, restores a revised predecessor, or removes only the evidence inserted by that corroboration. It retains the update history, audits, and created topics and entities. The update keeps its auto-applied status and records `undone_by` and `undone_at`. Each invalidation retains the first `stale_since` and changes the Brief's `updated_at` so synthesis can fence work against intervening edits.

### Phase 3 status

The `studio-schedules` cron checks up to 25 Locations and queues up to five eligible topics per Location. It starts with the deepest topics and waits for stale children before synthesizing their parent. A topic or subject root gets a Brief on first use when it has takeaways or citable child layers.

- `studio.knowledge_synthesize` uses `studio.knowledge-synthesize.v1` for one structured generation. It writes one headline of up to 120 characters, one summary of up to 600 characters, and a lens-organized Markdown brief. Each brief sentence cites the IDs of its input takeaways. A parent can also cite current takeaway IDs supplied with its child layers. Sparse evidence can produce a shorter brief.
- The snapshot ranks official and internal takeaways first, then independent source count, total evidence count and recency. Bounds include 48 direct takeaways, 1,000 characters per statement, six entity names per takeaway, 16 children and 16 cited IDs per child. Independent byte limits can reduce those counts. The saved generation metadata records included and omitted coverage. Speaker claims retain their unverified flag when no official or internal evidence confirms them.
- Queue deduplication uses the Location, topic, brief version and exact `updated_at`. Completion saves the brief atomically with the job lease. An intervening invalidation or pin marks the job `staleAtCompletion` and preserves the current brief. A completed child invalidates its ancestors when its headline, summary or citation set changes. A topic that loses its last citable input clears its generated layers without calling a model. An uncertain or failed generation can be retried through an explicit refresh or a new input revision.
- The operation uses the Location's `summaries` task family. Background uses Location-hosted ChatGPT or an ordered Location OpenAI key with budget. A refresh can use the requesting Account's ready paired Mac. That companion reports `knowledgeSynthesisVersion: 1` and uses the existing `studio.text_run` lease. Cloud starts can fall back across eligible hosted routes, and a Mac capacity wait can advance to an eligible hosted route before generation.

Server APIs in `lib/studio/knowledge-synthesis.ts`

- `getTopicLayers(locationId, topicId): Promise<TopicLayers | null>` reads `{ headline, summary, brief, citedInsights, stale, generatedAt, model, pinned, coverage }`. `citedInsights` is an array of takeaway IDs. `generatedAt` and `coverage` come from the completed generation. The caller needs access to the Location.
- `requestSynthesis(locationId, requestId, topicId): Promise<SynthesisRequestResult>` returns `queued` or `already_queued` with a job ID, or `pinned`, `empty`, `waiting_for_children` or `route_unavailable`. Replaying an accepted request ID returns the same result.
- `editTopicBrief(locationId, requestId, topicId, layers): Promise<{ topicId; pinned }>` lets a Location owner or admin save and pin `{ headline, summary, brief }`. Passing `null` unpins the layers and marks the topic stale. Existing owner text stays visible while regeneration is pending.
