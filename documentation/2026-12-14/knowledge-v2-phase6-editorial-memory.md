# Phase 6.2 editorial memory

Subject settings let each decision maker inspect recent Review decisions, confirm or edit suggestions, add instructions and forget saved rules. Each subject can hold four confirmed preferences per current Location membership. Each instruction can contain up to 180 characters.

The Review writer records metadata for accepted edits, human skips and reversals. It reads eligible evidence from the actor's ordinary pastes and shared web intakes. It stores neither source words nor edit text in observations. Two independent source units can suggest concise wording after deletion-only edits, or a more specific evidence check after skips or reversals of the same operation. The settings panel links to the supporting decisions. An Undo withdraws the original edit's support. Forget records a cutoff so older evidence and exact paste repeats cannot restore a dismissed pattern. Erasure removes observations and deletes preferences that depend on the erased decisions.

Current confirmed instructions enter the actor's own approved learning lease at claim time. The native and compact Ollama prompts use them as editorial guidance. The job row does not store them. Subject triage continues to use its existing settings and recommendation path.

## Verification

- Restored the synthetic Phase 5 PG17 and pgvector dump. Applied migrations 57000 through 61000. The [editorial Review checks](../../studio/tests/knowledge-phase6-editorial-assertions.sql) passed accepted edit, Skip, replay, independent evidence, Undo, stale confirmation, confirmed and edited claims, explicit instruction replay, erasure, forgetting and actor, subject and Location isolation. The fixture used the existing leased paste helpers. Conflict and temporal Review checks passed on the same schema.
- The [project checks](../../studio/tests/knowledge-project-ollama-assertions.sql) passed confirmed rules on local overview and topic claims, separate triage, local-only routing, and exclusion of a private project Undo from observations. The [routing script](../../scripts/test-studio-ai-routing.sh) runs both sets of assertions against the final schema. The original Phase 2 fixture requires its pre-routing seed, so its original full run remains at the existing script position. The restored dump already had its fixture Location enabled.
- All 32 companion and Review tests passed. The native paste prompt carried four maximum-length instructions. Compact paste and topic prompts carried a confirmed instruction. The overview control had none. The compact fixture used a 16,384-token model context and reported maximum first-request bounds of 5,148 for paste, 5,616 for overview and 6,396 for topic.
- Changed-module TypeScript and routing script syntax checks passed. A browser fixture used the actual settings component and Radix dialogs with synthetic action responses. At 1280 × 800 and 390 × 720, keyboard entry, initial focus, focus containment, edit, confirm, forget, Escape and focus return passed. Populated and empty views fit the viewport. Signed-in acceptance, the full routing suite, the build and the rollback rehearsal remain integration checks.

## Phase 6.4 handoff

Read active preferences under the same subject and recorded decision maker. Bind rule IDs and versions to the maintenance comparison alongside topic pins and Statement revisions. Recheck that snapshot before applying a maintenance proposal. An edit, forget, Undo, erasure or membership change can invalidate the saved context. Use the existing refresh and retry path when it changes.

When reporting editorial quality, count independent human decisions and distinct changed facts. Keep model suggestions separate from confirmed rules. The observation table covers eligible sources from this migration onward. Use existing Review receipts for earlier metrics.
