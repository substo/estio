# AI Configuration & Integration

**Last Updated:** 2026-06-28

Estio uses Google Gemini models across conversation drafting, selection actions, content generation, import flows, and audio transcription. OpenAI can be configured as a text-generation alternative, but live/audio transcript paths remain Google-specific until a dedicated quality and latency evaluation proves otherwise.

Estio also has an experimental ChatGPT subscription text provider based on the OpenClaw/Codex auth design. It is intentionally separate from the OpenAI Platform API-key provider because ChatGPT subscription auth is not a general `/v1/responses` API credential.

For canonical AI automation runtime architecture (policies, decisions, jobs, suggested response queue), use:
- `documentation/ai-skills-runtime-implementation.md`

## AI and feature settings

The shared AI page at `/settings/ai` manages Location connections, task models, fallback order and usage limits. The app stores routing and feature configuration in the `location.ai` settings document. API keys are encrypted in `settings_secrets`.

CRM feature controls have separate pages under Settings, linked from their features:

- `/settings/conversations` holds default reply language, WhatsApp transcription and retention, and the Skill Runtime controls.
- `/settings/contacts` holds contact classification, requirements intelligence, and outreach.
- `/settings/live-assist` holds session disclosure, audio, transcript and model options.
- `/settings/property-media` holds property import and design models and Precision Remove.
- The Business Profile's Brand voice section stores writing instructions shared by CRM and Studio.

The Skill Runtime section manages per-skill policies, decision simulation, manual execution, and runtime job summaries. Its UI is in `app/(main)/settings/_components/crm-features/skill-runtime-settings.tsx`.

## OpenAI Integration Page

**Path:** `/settings/integrations/chatgpt-subscription`

This is the canonical UI for all OpenAI-related setup:

- ChatGPT subscription provider sign-in/connect flow.
- Optional per-user ChatGPT/Codex access token.
- Personal OpenAI Platform API key and personal default text model.
- Location/admin OpenAI Platform API key and organization default text model.

Underlying storage remains:

- Location/admin OpenAI API key: `LOCATION` / `location.ai` / `openai_api_key`
- Location/admin OpenAI model: `LOCATION` / `location.ai` / `openAiTextModel`
- Personal OpenAI API key: `USER` / `user.integrations.openai` / `openai_api_key`
- Personal OpenAI preferences: `USER` / `user.integrations.openai` with `enabled` and `defaultTextModel`
- Personal ChatGPT subscription preferences: `USER` / `user.integrations.chatgpt_subscription` with `enabled` and `defaultTextModel`
- ChatGPT subscription access token: `USER` / `user.integrations.chatgpt_subscription` / `chatgpt_codex_access_token`

## Core Fields in `location.ai`

- `googleAiApiKey` (stored as encrypted secret in `settings_secrets`)
- `googleAiModel` (general / draft default)
- `googleAiModelExtraction` (stage 1 extraction)
- `googleAiModelDesign` (stage 2 design)
- `openAiTextModel` (OpenAI text-generation alternative; stored with `openai:` prefix)
- `precisionRemoveEnabled` (per-location toggle for masked property photo removal)
- `outreachConfig` (`enabled`, `visionIdPrompt`, `icebreakerPrompt`, `qualifierPrompt`)
- `automationConfig` (legacy compatibility payload; not the primary runtime control plane)

## Model Catalog Source

Google model options come from two sources:

1. Dynamic fetch from Google Models API (`v1beta/models`, paginated).
2. Curated fallback/alias list in `lib/ai/models.ts`.

OpenAI text model options are fetched separately from OpenAI’s `/v1/models` endpoint using the location OpenAI API key. The app caches that list for 24 hours via `unstable_cache` and filters it to text-generation candidates. If the API key is missing or the endpoint fails, the UI falls back to a small curated OpenAI text-model list so saved settings remain editable.

At runtime, OpenAI text calls resolve credentials in this order:

1. Current authenticated user’s enabled personal OpenAI key.
2. Location/admin OpenAI key.
3. `OPENAI_API_KEY` environment variable.

Personal keys, the user’s preferred OpenAI text model, location/admin keys, the location OpenAI text model, and ChatGPT subscription settings are configured from `/settings/integrations/chatgpt-subscription`.

OpenAI server API calls use bearer API keys or short-lived access tokens; consumer ChatGPT login is not an API authentication mechanism for this app. See OpenAI’s API authentication and model-list references:
- https://developers.openai.com/api/reference/overview#authentication
- https://developers.openai.com/api/reference/resources/models/methods/list

### ChatGPT subscription model discovery

Estio and Substo keep each subscription catalog separate from the API-key lists above. A provider adapter defines how to connect. The connection reports the model choices.

- Hosted Codex uses `CHATGPT_SUBSCRIPTION_TRANSPORT=codex_cli` and an optional `CODEX_CLI_PATH`. Authorize the personal or Location connection in the app. A paired Mac does not supply a hosted credential.
- After device authorization and on the daily 03:17 server schedule, the hosted worker reads each eligible connection separately. The isolated Codex app-server checks the account type and pages through `model/list`. It submits no prompt. The existing provider catalog stores visible text models and the provider default for that login.
- Two workers start probes for up to two minutes. Each probe has a 15-second deadline. Busy credentials defer. Daily rotation gives later accounts a turn. Check the subscription counts for failed or deferred scopes, even on HTTP 200.
- Only a complete report replaces a catalog. A failed refresh preserves the last complete report for up to 48 hours from discovery. A new login invalidates the old report. Personal choices require membership and personal preference. Background tasks use eligible workspace connections.
- A named choice uses the `chatgpt_subscription:` prefix. Automatic selection follows the reported default. Without a reported default, Codex chooses its native default. Never substitute the first alphabetical entry. Reject a retired named choice before generation. A specific subscription request cannot fall back to a paid API.
- The paired Mac reports its own signed-in CLI options at startup and during regular discovery. The server rejects reports older than 24 hours. An offline Mac cannot refresh through the hosted cron. See [AI workflows](ai-workflows.md).
- A listed model can still fail a provider entitlement or capacity check. A model refusal does not invalidate the login. Keep provider approval, budget, task permissions and the no-replay rule in force.

Use `scripts/test-subscription-catalog.sh` with local PostgreSQL tools to check the scheduled service, Settings, login changes and execution arguments. It uses disposable records and a simulated CLI.

Because Codex subscription usage does not expose normal per-call token pricing, runtime cost metadata uses `provider_pricing_unavailable` with estimated token counts derived from prompt/output text length.

OpenAI pricing is not returned by `/v1/models`; do not treat model discovery as pricing discovery. The app can refresh official OpenAI organization cost telemetry from the Admin Costs API when `OPENAI_ADMIN_API_KEY` or `OPENAI_API_KEY` has the required organization access:

- https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage

That cost endpoint returns historical billed cost buckets, not a per-model token-rate table. Runtime OpenAI cost estimates therefore use `provider_pricing_unavailable`: token usage is recorded, but the numeric cost remains `0` with a low-confidence note rather than pretending OpenAI usage is free or applying Google/Gemini rates to OpenAI calls.

### Provider Catalog Refresh

Provider catalog discovery is refreshed by cron so user-facing AI calls do not fetch provider pricing or model lists on the hot path. The cron route below refreshes hosted ChatGPT subscription catalogs, Google Gemini model availability and official Gemini pricing metadata, invalidates and warms the OpenAI text-model cache for every location and enabled user with an encrypted OpenAI key, and attempts to refresh OpenAI organization cost telemetry for the last day when a deployment-level OpenAI key is configured:

- `GET /api/cron/ai-provider-catalog`

This route intentionally does **not** scrape or invent OpenAI token-rate pricing. Gemini pricing is read from Google's official Gemini API pricing page and stored on provider catalog records. Runtime AI usage metering reads stored catalog pricing only; if pricing is missing, numeric cost remains `0` rather than blocking generation on a provider pricing fetch or applying stale hardcoded rates. The route response includes `pricingRefresh` metadata showing whether official provider pricing/cost telemetry was refreshed and the source URL used.

Deployment scheduling:

- Hetzner crontab: `scripts/install-cron.sh` installs `scripts/cron-ai-provider-catalog.sh` daily at `17 3 * * *`.
- See `documentation/scheduled-jobs.md` for the authoritative production schedule inventory.

Important aliases/constants:

- `gemini-flash-latest` (`GEMINI_FLASH_LATEST_ALIAS`)
- `gemini-2.5-flash` (`GEMINI_FLASH_STABLE_FALLBACK`)

For property image enhancement:

- `Polish` analysis uses the shared model catalog filtered down to structured image-analysis candidates.
- `Polish` generation uses the same shared catalog filtered down to image-editing/image-output candidates.
- Those filtered lists are built in `lib/ai/model-capabilities.ts` and returned server-side from `getPropertyImageEnhancementModelCatalog()`.

The UI list is deduped and sorted, and curated aliases remain available even if Google API omits them.

## Server-Resolved Default Logic

Defaults are resolved server-side in `lib/ai/fetch-models.ts`.

For a location:

- `general` and `draft` default -> `googleAiModel` if set
- `extraction` default -> `googleAiModelExtraction`, else `googleAiModel`
- `design` default -> `googleAiModelDesign`, else `googleAiModel`

If not configured:

1. Use `gemini-flash-latest` when available
2. Else use `gemini-2.5-flash`
3. Else use first available Flash model
4. Else final fallback `gemini-2.5-flash`

### UI Consumers

- The previous CRM AI editor loads picker defaults from `getAiModelPickerDefaultsAction()`.
- The shared conversation composer (`conversation-composer.tsx`) uses `getAiDraftModelPickerStateAction()` for both chats mode and deal mode.
- Property photo enhancement uses `getPropertyImageEnhancementModelCatalogAction()` so the modal can show one dropdown for analysis models and a separate dropdown for generation models.
- Under `workspaceV2`, the selected thread still uses the same shared composer/model picker path, so the performance rollout does not introduce a second conversation-model source of truth.

This keeps picker defaults consistent across screens.

## Conversation AI Model Reuse

Inside chat, the selected model is reused by:

- AI Draft generation
- `Paste Lead` (selection)
- `Summarize` (selection -> CRM log)
- `Custom` (selection + user prompt)

This ensures the same model behavior across drafting and selection workflows.

## Cost & Usage Tracking

For selection actions using LLM:

- `Summarize` and `Custom` persist `AgentExecution` usage/cost metadata
- Conversation token/cost counters are incremented

For property image enhancement AI operations:

- All image enhancement routes (`analyze`, `generate`, `precision-remove`, `room-type/predict`) record usage in the unified `AiUsage` metering table.
- Cost is calculated centrally via `lib/ai/pricing-engine.ts`.
- See `documentation/ai-usage-metering.md` for full architecture.

`Find Contact` is non-AI and does not create model usage traces.

## Pricing Default Note

`lib/ai/pricing.ts` still exports `DEFAULT_MODEL = gemini-3-flash-preview` for generic fallback/cost contexts.

For user-facing pickers and chat defaults, the effective model is resolved through `fetch-models.ts` as described above.

## Key Files

- `lib/ai/models.ts`
- `lib/ai/fetch-models.ts`
- `lib/ai/property-image-enhancement.ts`
- `lib/ai/property-image-precision-remove-config.ts`
- `lib/ai/property-image-precision-remove.ts`
- `app/(main)/settings/_components/crm-features/actions.ts`
- `app/(main)/settings/_components/crm-features/crm-feature-settings-form.tsx`
- `app/(main)/admin/conversations/actions.ts`
- `app/(main)/admin/conversations/_components/conversation-composer.tsx`
- `app/(main)/admin/conversations/_components/chat-window.tsx`
- `app/(main)/admin/conversations/_components/unified-timeline.tsx`

## Precision Remove Image Editing Setup

The `Precision Remove` image-editing mode uses the same **Google Gemini / Nano Banana image model** path as property image generation.

It uses the per-location Google AI API key from AI Settings, resolved through `resolveLocationGoogleAiApiKey(locationId)`.

### Required Setting

- Open `/settings/ai` and follow the Google Gemini connection link.
- Turn on `Enable Precision Remove` in the previous CRM AI editor.

Vertex AI / Imagen service-account credentials are not required for the current Polish, Precision Remove, or output-settings flows. Google documents Imagen generation models as deprecated with a shutdown date, so new property image work should stay on Gemini image models unless a separately approved Vertex-only feature is introduced.

### How The App Gates Precision Remove

The location enable toggle is evaluated in:

- `lib/ai/property-image-precision-remove-config.ts`

The mode is usable only when:

1. the current location has a Google Gemini AI API key
2. the current location has `Precision Remove` enabled in the previous CRM AI editor

### Quick Verification Checklist

After saving AI settings:

1. Restart the app server.
2. Open an existing property in admin.
3. Go to `Media`.
4. Click `Enhance` on a persisted image.
5. Confirm the modal shows both:
   - `Polish`
   - `Precision Remove`

If `Precision Remove` is missing, check:

1. the location has a Google Gemini AI API key
2. `Precision Remove` is enabled for that location in AI Settings
3. the selected generation model is a Gemini image model

### Important Distinction

- `Polish` and `Precision Remove` both use the per-location Google AI configuration from Admin AI Settings.
- Output settings such as aspect ratio, crop/expand intent, upscale intent, and quality are composed into the same image request where possible.

## Related Docs

- `documentation/ai-draft-feature.md`
- `documentation/ai-agentic-conversations-hub.md`
- `documentation/conversation-management.md`
- `documentation/ai-property-image-enhancement-v1.md`
- `documentation/ai-usage-metering.md`

For exact conversations workspace/polling/search behavior, use `documentation/conversation-management.md` as the canonical reference.
