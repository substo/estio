# Substo live workflow test

Observed 2026-11-18 in the authenticated Substo app, active Substo Location. This report distinguishes live data saves from local code changes and external assistant work.

## Saved and verified live

- Business profile: canonical profile save returned 200; five supplementary onboarding edits returned 200. Read-back and mobile Profile tab show the new summary, offer, products, services, differentiators, audience hypothesis, voice/guardrails, words and four content pillars. Four pillars align with the current Content editor's Pillar 1–4.
- Replaced the incorrect suggestion that this is a Dublin marketing agency founded in 2018. Existing contact and website values were preserved. Before/after views and actual save command are in this folder. Audience strategy is explicitly labelled inferred; legal identity, pricing, customer proof, target markets, brand assets and confirmed competitor choices are not invented.
- The app shows 6/8 topics done; this is a coarse topic indicator, not proof every field is complete. Brand look and competitor set remain unfilled. Business stage, email, timezone, target markets/languages and other owner-specific facts still need real information. Onboarding was not falsely marked finished.
- Primary reference imported through Add source: https://substo.com/studio/library/291af992-3d9a-4178-b730-8b33fb04c596. Saved verbatim automatic captions (23,789 characters), original metadata/provenance, timestamped findings and editorial applications. Captions retrieved with yt-dlp outside the app; no claim of in-app automatic caption acquisition.
- Related official source imported: https://substo.com/studio/library/327b7d30-af49-4605-9fda-c8505a6011cb. YouTube Creators, Titles & Thumbnails. English captions retrieved and analyzed, then saved in the app with attributed findings.
- Original content: https://substo.com/studio/content/f93ee1ea-a95e-41fa-8305-da6e36edcf6e. Two outgoing source links verified. Script draft and production notes saved; Script stage, Pillar 1, approval unchecked. Full script and filming handoff also in substo-script-draft.md. This was authored by the current assistant outside the app's generation jobs using captions and the new profile.
- Mobile business-profile display checked at 390×844: document width 390, saved summary visible in Profile tab, unrelated agency offer absent. This is not keyboard or all-screen acceptance.
- Active Martin Mac: initially processing On, subscriptions signed in, Text work Off, text provider None. For the authorized subscription test, enabled Text work and selected Codex; no other settings changed. Desired config version 2 was acknowledged as applied. One Library summary on the related source subsequently completed and displayed with transcript basis. This establishes a real subscription summary execution, not all-workflow subscription support or proof that the UI's provider preference was honoured by the old runner.
- The primary source's subscription-generated summary also completed with saved-transcript basis (first 20,000 characters). Quality caveat: it described Think Media's own challenge promotion as a “sponsor plug”, which was not established by the analyzed transcript; original video metadata explicitly says not sponsored. No sponsorship assertion is used in the original script. Generated summaries therefore still require evidence review.

## Native extraction failure

https://substo.com/studio/knowledge/extractions/de27d543-16c2-470d-99b4-bca541977abd

The native extraction queued the selected first 8 of 12 transcript units, then failed with: “Add an OpenAI key in AI settings before retrying.” The Location has no saved API keys. The current hosted worker checks the key before an API attempt. No successful extraction, proposed insight records, approved findings or in-app script generation is claimed. The failed run is retained as evidence; it was not retried blindly. Full-transcript observations are stored as clearly labelled research notes outside that failed run.

## Important UX gaps

1. A connected AI is not the same as a ready provider for the selected operation. Onboarding, summaries and hosted text runs currently differ. Test prerequisites before queuing; show supported provider and exact blocker beside the next action. A missing API key should not be discovered only after a job fails when a subscription is already connected.
2. Automatic public captions are missing; users must retrieve/paste text. A successful import does not establish analysis readiness.
3. Extraction exposes 2,000-character units with zero-based ranges and a maximum of eight per run. This transcript needs multiple runs for full coverage. Prefer automatic bounded chunking, visible coverage and one reviewed result.
4. The current script snapshot uses only the first 600 characters from each of up to three outgoing links. It does not automatically include the business profile or approved knowledge findings. Raw transcript openings can exclude the relevant insight. Keep structured excerpts/approved findings and provenance, not just arbitrary prefixes.
5. Idea creation and source linking are separate in the serving release. A local tested slice adds atomic source-to-idea creation and next-action guidance but is not deployed.
6. There is no dedicated approved/versioned template selector or template application path in the tested workflow. The proposed proof-first template is stored in Production notes, remains unapproved and is not presented as a standalone approved Library template.
7. Filming handoff is manual script/shot-list/production notes. The content graph of connected ideas, categories, transcripts, scripts and reusable knowledge is future product direction.
8. Profile research matched a different business by name. The intended domain, product description and owner corrections should anchor entity matching before unrelated third-party claims are proposed.

## Intended low-friction journey

Four user decisions: (1) paste reference and desired audience outcome; (2) review findings and choose the original concept, with optional additional sources in place; (3) review the script in a previously approved template using the active business profile; (4) approve the final script and receive the filming handoff. Provider routing, chunking, provenance and linking should carry forward automatically. This is a target, not a measured current click count.

## Shared implementation candidate — 2026-11-18

Implemented locally across the shared Estio/Substo code: atomic source-to-idea creation, source readiness and next-action guidance, single-idea script selection, explicit paired-Mac subscription versus paid Location OpenAI routing for extraction/reviews/briefs, workflow readiness, configuration/authority/replay fences and validated completion/application. A bundled, versioned capability guide now reaches actual CRM/Studio/onboarding prompts rather than relying on documentation being present in production. CRM interactive routing, website usage attribution, edition/modality checks, Live Assist prompt context and skill tool permissions were integrated.

Interactive CRM context propagates through classification, sentiment, skill planning, tool-result synthesis and critique. Interrupted interactive jobs stop rather than fall back to a background provider. Interactive memory uses saved insights without a hidden embedding call. Existing background embeddings and legacy coordinator early-key gates remain separate limitations; no universal provider parity is claimed.

No new production migration, deployment, provider call or companion-code restart was performed for this candidate. The live extraction failure remains evidence of the serving release. New route acceptance requires the additive migration and updated Node companion, followed by authorized provider and desktop/mobile/keyboard checks. Automatic caption retrieval, related-video discovery, full evidence/profile propagation, approved-template enforcement, knowledge graph and packaged filming export remain product gaps.

Implementation details and reproducible checks: repository `documentation/ai-workflows.md` and `documentation/substo-reference-workflow-test.md`.

Local verification: 81 combined no-provider tests and the PostgreSQL 17 routing assertions plus 6 database-layer tests passed. No new live provider run occurred.

Integrated production build passed. Separate typecheck retains 371 diagnostics; the five in edited files are unchanged source from HEAD, and new files have no diagnostics. A corrected sentiment test fixture passed all seven loader tests again. Candidate remains local, uncommitted and undeployed.
