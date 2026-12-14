# Knowledge Phase 3 adapter verification

## Scope

- [Ollama migration](../../prisma/migrations/20261219245000_knowledge_v2_ollama_pastes/migration.sql) adds saved-paste routing. AI Settings selects an installed Research model. The adapter requires an applied Text work setup and an Ollama service on Mac loopback with cloud features disabled. It checks the model digest, context and structured output. It sends full prompts with truncation disabled. [Ollama local settings](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) · [Ollama structured output](https://docs.ollama.com/capabilities/structured-outputs)
- A local-only paste pins to the requester's first admitted Mac. Its proposals wait for manual review. A person can keep a proposal in shared Knowledge. This explicitly releases its text and citations to the usual approved Knowledge readers. The processing restriction applies to the saved paste and the unapproved proposals.
- Codex and Claude use the existing restricted CLI and broker. Version admission tests authentication, the narrow tool transport, JSON parsing and reported usage. The native process test checks cancellation and timeout. A selected model receives its own synthetic check. Failed model checks appear in Computer settings and use the existing notification path.

## Verification

- The final routing suite runs alongside the grant, budget, recovery and replay fixtures on disposable PostgreSQL 17.10 with pgvector 0.8.0. The [adapter fixtures](../../studio/tests/knowledge-recovery.test.ts) exercise actual saved order, pinned Mac takeover rejection, stale completion, provider attribution, no paid charge from Ollama, manual review, and lost paid responses. Extraction runs through the real metered, structured OpenAI adapter with fake HTTP. The provider hold is retained on a lost response. An authorized result settles once.
- 249 focused routing, adapter, prompt, E5, Settings and rendered screen tests passed. Changed-file TypeScript and `git diff --check` passed.

## Independent check on the paired Mac

I checked the client from `46fac506` against the local Ollama daemon on 14 December. The loopback version endpoint returned 0.40.19. The status endpoint returned `cloud.disabled=false`. A separate read of the model list found zero installed entries. The actual discovery method returned zero models. Replaying the same status through the injected transport confirmed that discovery stopped after the status check. It made no chat request.

The 14 tests in `lib/studio/companion/knowledge-ollama.test.ts`, `lib/studio/companion/knowledge-cli-admission.test.ts` and `lib/ai/knowledge-agent-admission.test.ts` passed again. No model was installed, no configuration changed and no inference ran. This confirms rejection of the current setup. Positive local generation remains verified only with a simulated adapter.

## Integration limits

- A fresh lease checks the order across eligible Macs. In-lease fallback uses candidates on the assigned Mac. Ollama supports stored paste comparison. An oversized whole conversation exchange waits at its saved position with the supported size limit. Conversation analysis and other unsupported operations have no Ollama route.
- The additional end-to-end paid transport proof covers extraction. Existing fixtures still cover synthesis reservations and settlement. Curator prompt and adapter tests use controlled responses.
- Physical Mac acceptance must check the installed Ollama version, latency, CLI behavior, resource pressure and signed-in UI. The companion release bump, integrated build and production rollback gate follow separately. The fixtures used no live providers or production resources.
