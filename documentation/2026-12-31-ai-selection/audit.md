# AI model selection audit

Baseline 5255d6874 through a764a13a0, fetched from release/studio-go-live. Both editions use these paths. The source graph for pilot-20261220-platform-ai-settings reaches lib/ai/routing.ts through components/ai-settings/load.ts and lib/ai/routing-service.ts. The graph reports partial coverage. The following checks also follow jobs, SQL and spawned processes.

DearBuild, AI connections and preferences, revision 2. Estio direct-rule-7ef80d55-0595-4c8a-9484-ce4232fd8984 from direct-original-7ef80d55-0595-4c8a-9484-ce4232fd8984 and Substo direct-rule-0ef4d9f0-233e-458f-b7fe-3d642efbc896 from direct-original-0ef4d9f0-233e-458f-b7fe-3d642efbc896 agree. Connections owns credentials, AI owns models, order and limits. Devices owns pairing. Media and text choices stay separate. The records give incomplete outcome and release history. They establish no model or reasoning preference.

| Path at baseline | Failure or constraint |
| --- | --- |
| AI settings → connections-store → routing → crm-routing → coordinator / llm | Provider options include non-text models. The resolver accepts arbitrary hosted IDs. CRM picks a second time after admission. The personal slot is synthetic. The credential executor checks membership and login later. A stored OpenAI prefix can reach a second prefix. |
| subscription-model-probe → subscription-catalog → chatgpt-subscription | Account-bound reports expire after 48 hours. Automatic delegates to the CLI when no default is listed. An explicit missing model stops. Input and effort metadata are discarded. |
| Knowledge reading levels → studio_admit_text_route_before_synthesis → companion/text-run → providers | Migration 20261218420000 injects Luna for an unset Codex choice. Migration 20261219241000 restricts Setup to the same provider but retains the override. A compact prompt forces low effort on both CLIs, including compatibility checks. A same-version account change can reuse an earlier list. |
| Studio paid text → studio_admit_text_route → worker/openai-text | SQL resets the model to its column default. The usage constraint, rate version and worker require one model. The worker forces none. The explicit paid button checks only the key. |
| Conversation draft → coordinator and llm | Simple and complex drafts send different numeric budgets. Other callers request zero even for incompatible models. |
| CRM audio, property photos, Studio media | Audio guesses from Flash and falls back from an invalid saved model. Property generation can search another provider or global catalog. Upload transcription has a fixed metered adapter. Library processing uses local audio or captions and OCR before text. Video planning, motion, editing, voice, music and assembly are separate stages. |
| Automation | Background jobs must retain actor, delegation, local-only, approval, quotas, budget and replay restrictions. A source URL or transcript is text. It provides no evidence of native video support. |
| Platform Health and Build | Operator investigations, T3 coding and project history have separate owner policies. Astra High describes this coding session. It supplies no customer default. |

## Design challenge

A global preferred model would bypass adapter, credential and cost constraints. Catalog presence cannot establish capability or spending authority. Resolve the specific model before eligibility. Check exact adapter evidence and a scoped report separately. Recheck at execution. Keep the provider default when no effort was requested. Reject unknown overrides. Keep the existing Studio billing contract until another model has matching rates, reservation and reconciliation. Never substitute that model for a different explicit choice.

## Selection after the changes

The shared implementation uses `lib/ai/model-policy.ts` version `2026-12-31.1`, the operation matrix in `lib/ai/workflow-capabilities.ts` v38, and the eligibility checks in `lib/ai/routing.ts`. Model labels in `lib/ai/models.ts` confer no access. Each adapter still owns its request format. The later DearBuild queries for Live Assist and property imports returned no confirmed feature-specific rule for either edition. Preserve the existing operation and edition checks.

| Consumer | Decision and recovery |
| --- | --- |
| Settings and Connections | Compare changed model pins and effort with the authorized report. Keep unchanged stale pins for repair. Refresh the list after reconnecting. Select another reported model or clear the pin. A valid key alone cannot qualify an API text model. |
| Conversations and CRM | A request pick overrides its own kind. Task, step and migration choices follow. The authorized subscription order still applies before paid APIs. A subscription pick restricts the route to that login. A personal step requires membership, preference and interactive execution. A personal CRM login cannot run a Mac job. CRM rechecks API availability after loading the key. |
| Background and automation | Skip personal CRM credentials. Require the existing owner and delegation checks on Mac jobs. Retain the SQL cost holds, schedule checks and lease fences. A confirmed pre-generation rejection may advance within the allowed order. An uncertain result cannot trigger a second request. A missing subscription pin or effort blocks paid fallback. |
| Knowledge and Studio | Keep the prompt short for takeaways. Remove the special model and both low-effort flags. SQL preserves the admitted model or the provider default. A mismatched fixed price fails admission. Recheck pinned models on the Mac even if the CLI version did not change. Synthesis checks current eligibility and the queued model. Local-only research and E5 indexing keep their original funding rules. |
| Imports, leads, summaries and research | Use CRM extraction for generic scraping, Crawl4AI markdown, feed mapping and property text. Check the Location order and image capability before sending a JPEG to Gemini. Skip an unavailable optional screenshot. No implicit switch from a subscription to a vision API. Codex search is a tool. The Responses adapter supplies web search only for confirmed models. Other research uses supplied pages. |
| Property media | Separate native image-to-text analysis from text plus image editing. Check the requested model on its own key. A missing saved choice requires reselection. Precision Remove requires the Gemini edit adapter. No subscription image entitlement follows from a text model listing. |
| Viewing and audio | Quick Assist uses the current Location key catalogs and the login's text choices. Live translation checks its own provider lists. Credential replacement invalidates its cache. Native speech translation, replay synthesis and transcription have separate input and output contracts. CRM transcription requires audio input and text output. Studio uploads use the fixed transcription rate and model. |
| Video | A local transcript, OCR, saved captions and selected frames are separate inputs. A text summary of these inputs does not establish native video ingestion. A script, edit decision, motion asset, narration, soundtrack and rendered video can use different tools. The shared text route grants no video output capability. |

### Evidence behind the profiles

The registry describes the supported subset of each adapter. Its source labels identify either vendor evidence or an existing repository integration. Unknown model IDs and unknown effort names have no inferred API permissions. An API listing can lag a plan change. A successful discovery cannot guarantee that generation will succeed.

- Google documents [2.5 Flash](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash), [Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash-lite), [Pro](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-pro) and [thinking budgets](https://docs.cloud.google.com/gemini/platform/models/capabilities/thinking). Apply an internal numeric target only within the model's supported range. Leave automatic reasoning alone for aliases or incompatible targets.
- OpenAI documents [GPT-4o mini](https://developers.openai.com/api/docs/models/gpt-4o-mini), [GPT-4.1](https://developers.openai.com/api/docs/models/gpt-4.1) and [GPT-5.4 tools](https://developers.openai.com/api/docs/models/gpt-5.4). The API model list does not supply a per-login effort menu. No new API effort is imposed.
- The image adapters in `lib/ai/property-image-enhancement.ts` have their own request shapes. See [GPT Image 2](https://developers.openai.com/api/docs/models/gpt-image-2) and [Gemini Flash-Lite Image](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite-image). The other exact adapter entries record implementation support. They do not predict provider retirement or access.
- The hosted Codex probe reads visible text models and supported reasoning efforts. `lib/ai/subscription-catalog.ts` binds them to the login. API and hosted reports expire after 48 hours. Mac reports expire after 24 hours. An automatic CLI run can use the native default without a listed default. The Mac adapters do not promise a model-specific reasoning menu. Leave effort unset. A queued Knowledge synthesis job stores its model and reads current reasoning when it starts.
- The billing sources are `lib/studio/worker/openai-text.ts`, `lib/studio/worker/openai-transcribe.ts` and the existing SQL usage contracts. Preserve the metered Studio profile and its rate version together. No new rate, budget, credential, subscription or grant was created.

### Release and limits

Apply `prisma/migrations/20261231150000_ai_model_admission/migration.sql` through the canonical migrate-only release with the web app and workers. A changed SQL function stops this migration if its expected clauses are absent. Distribute `studio-companion-119` separately. Older installations can still apply the previous effort setting. Refresh catalogs for each login and key, then check the current device reports.

Local fixtures cover saved configuration, request boundaries and failure handling. They do not verify live entitlement, CLI account behavior on a physical Mac, invoices, deployed jobs, browser interaction, or generated media quality. Independent video rendering, voice and music backends retain their own operation policies. This change does not certify every external model or the behavior of a moving alias. Operator-only Build and Platform Health policies remain separate.

## Local test record

The comparison used release tip `a764a13a0`. All provider requests used fabricated content and stub transports. No billable endpoint received a prompt.

| Check | Result |
| --- | --- |
| Focused suite below | 441 passed. Includes both edition policies, Settings rendering, prompt capture, unknown model and modality rejection, changed device login, offline devices, account revocation, denied spending, automation and the no-replay rule. |
| `bash scripts/test-subscription-catalog.sh` | 3 passed on disposable PostgreSQL 17. Settings payload → saved Location document → current login → CLI arguments in both editions. The fake CLI received the selected ID and effort. Unsupported effort stopped before prompt delivery. Captured Gemini and Responses bodies. A replaced API key invalidated an already planned request. |
| `bash scripts/test-studio-ai-routing.sh --model-selection` | 8 reply tests passed and the SQL assertions passed after the video and reply migrations. The fixture checks the actual job payload for an automatic and a pinned takeaway. The test transaction rolls back. |
| Outgoing media requests | Captured Gemini native JPEG, Gemini image editing, OpenAI image-edit form and upload transcription form. Rejected unsupported models before send. The Companion tests captured Codex and Claude arguments without an effort flag. |
| Focused TypeScript comparison | 21 diagnostics on both revisions. The same files, codes and causes recur. The reminders diagnostics moved by one line and TypeScript printed fields in a different order. The baseline compiler read the original tracked files from Git with the same dependencies. |
| Whole repository | Full typecheck exceeded the default heap. The larger retry stopped under memory pressure. The full Studio routing suite stopped at the inactive backup restore assertion in `studio/tests/knowledge-erasure-storage.test.ts` before the new migration. The separate migration run passed. These broader checks remain open. |
| Source integrity | `git diff --check` passed. The production guard scans model and effort literals in app, components and lib. Dynamic dispatch, SQL, external configuration and operator policies also need review. |

Run the focused checks from the task checkout with the shared dependencies. The reserved localhost port prevents an accidental application database connection.

```bash
NODE_ENV=test DATABASE_URL=postgresql://test:test@localhost:1/test node_modules/.bin/tsx --experimental-test-module-mocks --test --test-concurrency=2 \
  lib/ai/{routing,crm-routing,connections,crm-route-loader,location-ai-route,knowledge-agent-admission,llm,coordinator,model-capabilities.live,provider-model-catalog,openai-models,fetch-models,chatgpt-subscription,subscription-model-probe,property-image-model-routing,property-image-enhancement}.test.ts \
  lib/studio/companion/{route,companion,knowledge-cli-admission,text-run,video-transcribe,video-loop}.test.ts \
  lib/studio/worker/{idea-review,brand-profile,script-brief,knowledge-extract,knowledge-synthesis,transcribe-upload}.test.ts \
  components/ai-settings/location-ai-settings.test.tsx \
  lib/ai/property-image-precision-remove.test.ts \
  lib/conversations/reply-journeys.test.ts \
  lib/studio/knowledge-synthesis.test.ts \
  lib/ai/{model-policy,crm-workflow-capabilities}.test.ts \
  lib/viewings/sessions/quick-assist-cost.test.ts \
  lib/viewings/sessions/quick-assist-catalog.test.ts \
  lib/viewings/sessions/translation-engines.test.ts \
  lib/ai/runtime/{interactive-routing,manual-draft-routing}.test.ts \
  lib/ai/orchestrator-routing.test.ts \
  lib/studio/{readiness,text-readiness,source-details-readiness}.test.ts \
  lib/onboarding/{onboarding,device-route}.test.ts \
  lib/studio/companion/{onboarding-research,reply-setup,knowledge-triage}.test.ts \
  lib/studio/{knowledge-curator-policy,knowledge-discovery,video-template-policy}.test.ts \
  lib/crm/knowledge-lookup.test.ts \
  lib/settings/schemas.test.ts \
  lib/ai/import-usage.test.ts \
  lib/properties/import-stream-handler.test.ts \
  lib/viewings/sessions/replay-speech.test.ts \
  lib/studio/video-assembly/model-prefs.test.ts
```
