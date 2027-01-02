# How Estio and Substo work

This is the short source of truth. It was written 2026-10-26 after the CRM went live on both apps, and later updated with the user's naming decision. Read it first. The other docs listed at the end are history and evidence; where they disagree with this page, this page wins.

Estio platform administrators use [System Health](system-health.md) to check both sites, shared resources and recovery gaps. They monitor the shared database under [Backups & recovery](platform-recovery.md). The admin action can queue a fixed backup request. Recovery stays outside the web runtime.

The [multi-Location Companion guide](2026-12-20-dearbuild/mac-connections.md) covers the shared Platform entry, per-Location Mac approvals and independent DearBuild relay. These changes require the updated application and Mac software.

## The product in one paragraph

One Next.js codebase serves two apps, chosen by the domain. **Estio** (estio.co) is the real-estate edition. **Substo** (substo.com) is the generic edition for anyone. Each app has the same two products:
- the **CRM**: contacts, conversations, pipeline, tasks, website and posting;
- **Studio**: content creation, research, competitor and virality tracking.

A customer is a **Location** (a business with a team; Substo screens call it a Brand), and it uses both products. There is no live billing. The [billing sandbox](2027-01-01-signup/verification.md) models one subscription per business. It cannot charge or grant access.

## Core principle: the customer's own machine and subscriptions first, not paid APIs

Decided by the owner, 2026-11-26. The app does as much as it can on the customer's own Mac, with the subscriptions they already have (Codex and Claude through their CLIs, ChatGPT for images) or with local models (Parakeet transcription, Qwen3-TTS voices, Stable Audio 3 Small music and effects, the built-in synth). Paid hosted APIs are never the default and are never used silently: a person turns one on, in Settings, with their own key. Consequences for design and testing:

- Every AI job has a free route on the Mac first; a hosted route is an explicit choice. A limit on one subscription (for example the Codex image limit) must not stop work another route can do: text and agent work fall back to the other available subscription and tell the person which one is being used.
- Local models must fit an 8 GB Apple-silicon Mac (one model loaded at a time) and have licences usable in a product; the person accepts a model's licence before it is installed.
- No local model generates video. Video comes from the footage people shoot; AI makes the script, storyboard pictures, voice, subtitles, motion graphics, music and effects around it.

### Expressive local voice on an 8 GB M1

Reviewed 2026-11-27. The product still uses its pinned Qwen3-TTS 0.6B 4-bit built-in voices: they fit the baseline Mac and share the existing MLX runtime, but they are dependable narration rather than strongly directed acting. No heavier model was installed during this review.

| Open model | 8 GB M1 verdict |
| --- | --- |
| **Dia 1.6B** | Expressive two-speaker dialogue, but the official runtime is CUDA-oriented and warns that very short generations can sound unnatural. Not a dependable M1 product path today. |
| **Orpheus 3B** | Strong emotion tags and streaming, but the released path is a 3B Llama/vLLM stack aimed at NVIDIA GPUs; smaller checkpoints remain roadmap items. Too heavy and operationally mismatched. |
| **Sesame CSM 1B** | Convincing conversational speech, but the official setup requires CUDA and its conversational context/reference workflow is heavier than short-form narration. Not an M1 integration candidate. |
| **Kokoro 82M** | The safest fallback: tiny, fast, mature Apple-silicon ports and many voices. It fits easily, but offers voice choice and speed more than instruction-led emotion or cloning. |
| **Chatterbox Turbo 0.6B (4-bit MLX)** | The most promising lightweight expressive experiment: tags and reference-voice cloning in roughly the same weight class as the current model. Hold for an isolated quality/licence/runtime test because the upstream research project is retired and the MLX port is community-maintained. |
| **Qwen3-TTS 1.7B CustomVoice (4-bit MLX)** | Best continuity candidate for instruction-led delivery and the existing named voices/runtime. Its approximately 2.3 GB snapshot plus generation state leaves little headroom on an 8 GB machine, so do not make it the baseline until an isolated memory/latency acceptance run passes. The current 0.6B checkpoint ignores style instructions. |

Decision: keep Qwen3-TTS 0.6B as the installed baseline; evaluate Chatterbox Turbo first for a small expressive option and Qwen3-TTS 1.7B only as an opt-in model. Kokoro is the recovery/fallback choice. Do not install Dia, Orpheus or CSM on the baseline Mac, and never substitute a paid TTS API silently.

Primary evidence: [Dia](https://github.com/nari-labs/dia), [Orpheus](https://github.com/canopyai/Orpheus-TTS), [Sesame CSM](https://github.com/SesameAILabs/csm), [Kokoro MLX](https://github.com/gabrimatic/kokoro-mlx), [Chatterbox Turbo MLX](https://huggingface.co/mlx-community/chatterbox-turbo-4bit), and [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS).

## Names: one backend name per thing

Decided 2026-10-27. In the database, code and docs, each thing has exactly one name, and Studio and the CRM use the same one. The screens may use friendlier words per app, through the vocabulary layer only.

| Backend name | Meaning | Screens | To fix in the backend |
| --- | --- | --- | --- |
| **App** | Estio or Substo: domain, login, edition. | Estio / Substo | Studio tables' `brand` column means the app; it becomes `app` |
| **Account** | One person's login in one app. The same email in the other app is a different account. | Account / profile | Prisma `User` + `authRealm` (fine as is) |
| **Location** | The customer: one business and its team. It owns all CRM and Studio data. | Estio: "Location"; Substo: "Brand" | Names using `brand` for a Location (`BrandInvitation`, `lib/brands`) become location names |
| **Team member** | An account with a role (Admin/Member) in one Location. | Team | `UserLocationRole` (fine as is) |
| **Companies** (CRM module) | Your *contacts'* companies. Not a Location. | Companies | unchanged |

**No Studio workspace.** Studio data belongs to the Location directly and uses the same `location_id` as the CRM. The approved merge uses the CRM PostgreSQL database: Prisma owns `public`, Studio SQL/functions own `studio`, and same-realm `UserLocationRole` is the authority without a stored team mirror. Production cutover completed on October 28: web, hosted worker, cron and companion endpoints use CRM Prisma's `studio` schema, with no runtime old REST transport or membership mirror. Old Studio remains frozen as fallback. The nullable `Location.studioWorkspaceId` field remains temporarily for recovery tooling only; its separate cleanup migration is deferred until the fallback window ends. Live build, verification and browser/Mac acceptance limits are recorded in `studio-merge-cutover.md`.

## Rules

1. **Build once, share it.** Every feature is one implementation used by both apps and both products. App differences are configuration (menus, wording, capabilities), never a copied page, editor or workflow.
2. **Separate logins.** There are two Clerk instances, and accounts never merge across apps. A Location belongs to one app, and only that app's accounts can join it (enforced in the database).
3. **One Location, both products.** Joining a Location gives CRM and Studio access by role. Invites go to the Location in the app, never to Studio separately.
4. **The active Location is the only tenant input.** It's a cookie, checked against membership on every request. The header, CRM, Studio, Team and Settings all read it. URLs carry no Location or workspace IDs. Retired workspace URLs return 404; there is no legacy-link compatibility.
5. **First Substo sign-in creates a Location** if the person has none and no pending invite, and makes them its admin. An invite joins its Location instead. Estio is unchanged (invites and onboarding).
6. **One shell, one header** (`components/app-shell/`). From left to right: the Location name, or a selector if there are several; Live Assist (Estio only); the bell; usage; the profile; the theme. The app logo is in the sidebar. Team and General live under Settings.
7. **Substo CRM is default-deny.** Property-only modules (listings, imports, prospecting, viewings, print designer, match campaigns) are blocked on the server. Unfinished modules show as *Setup pending*.
8. **No GoHighLevel** on either app. The app is clean and self-hosted.
9. **Everything live while developing.** Both apps are public for testing, and unfinished parts are allowed. Every committed change gets deployed, so the live app shows what works. Retain the verified cutover backups and frozen source; use the unified database recovery procedure before risky changes.
10. **All paid usage counts.** Every paid API call, AI or not, from CRM or Studio, is recorded against the Location. The header shows one daily and monthly total per Location. Shared CRM and Studio recorded totals are live. This is not provider invoice reconciliation; missing historical usage is not reconstructed.

## Provider preference principle

Everywhere the app uses AI models, local or cloud, **the user's ordered preference in AI settings decides**. No feature hard-codes a provider.

- **Default order.** Connected subscriptions and local models come first because they are free or already paid for. Any specific models the user adds, for example through OpenRouter or another provider, come after them as fallbacks.
- **Offline or unavailable.** When the Mac is offline, the next allowed option in the user's order runs. If the user allows only local options, the job waits for the Mac instead of going elsewhere.
- **Never silent.** A paid step runs only when it is in the user's order and within the monthly cap. The provider and model that actually ran are recorded.

**Current behaviour** (`lib/ai/workflow-capabilities.ts`, `lib/ai/routing.ts`, `/settings/ai`): each Location saves one ordered chain of Codex subscription, Claude subscription, hosted ChatGPT, OpenAI key and Gemini key. The first eligible step runs, and only before generation starts. The default before an admin saves an order is Codex, Claude, hosted ChatGPT, with no paid step. Studio text operations, Library summaries, onboarding research and CRM server text follow it.

**Operation constraints and remaining gaps**
- **No OpenRouter or user-added model step.** The only connection kinds are `device_codex`, `device_claude`, `chatgpt_subscription`, `openai_key` and `gemini_key`.
- **Local models are not in the order.** Parakeet transcription, OCR and the Mac's other local tools run on the paired Mac with no fallback step and no "local only" setting. The offline Mac simply makes the job wait.
- **Audio, realtime, image and vision use fixed adapters.** Upload transcription, viewing sessions, image enhancement and room-type work call OpenAI or Google directly, and embeddings call Gemini.
- **Library summaries are Mac-only.** A paid key in the order does not enable them.
- **CRM text has no paired-Mac executor.** The device Claude step is skipped, and the Gemini coordinator keeps its native adapter.
- **Generic scraping and feed mapping** use CRM extraction through the authorized Location order. See [model selection](2026-12-31-ai-selection/audit.md) for adapter limits.

## AI capabilities and instructions

[AI workflows](ai-workflows.md) owns the operation-specific provider matrix, execution prerequisites, limits and contributor contract. Its current provider-parity changes are a local candidate until canonical release. Runtime prompts explicitly import the bundled `lib/ai/workflow-capabilities.ts` contract; repository documentation is not automatically consumed by AI.

## Business profile and onboarding

All business details (contact, offer, market, brand voice and look, competitors, real estate) live in one Business profile, the settings document `location.business`; name, domain and time zone stay on Location. See [business data](business-data.md). New businesses fill it through the AI onboarding, which researches the business with the Location's own AI and asks the owner to confirm: [onboarding](onboarding.md).

## Data and hosting

- **CRM database** (Prisma and PostgreSQL 17 on Hetzner, [operations](postgres-handover.md)): accounts, Locations, teams, and all CRM data for both apps.
- **Studio target:** the same CRM database/pool, in schema `studio`, with Location foreign keys and canonical same-realm team authority. The old Studio Supabase project remains the frozen fallback after cutover; production cutover completed on October 28. Both projects remain Free; R2 keys are preserved.
- **Media** is in Cloudflare R2.
- **Shared settings** use one ordered list for the overview and both sidebar menus. The active Location supplies the business context. Both products open the same URLs and the same Settings sidebar. Links point directly to the destination. Settings ignores product hints in the query string. Breadcrumbs start at Settings. Business profile editing stays under General. The browser tab remembers the previous product for Back to app. This grants no access.
- **Connections** at `/settings/connections` groups personal sign-ins, shared services and AI providers. Social grants at `/settings/connections/social` work without an active Location. Google Workspace and Outlook use personal credentials. Estio messaging and CRM services belong to the Location. ChatGPT has separate personal and Location controls. Each API key has a direct page under `/settings/connections/`. Custom domains support OpenAI and Gemini keys for Location admins. AI settings control model selection, order and limits. WhatsApp account linking stays in Connections.
- **Devices** at `/settings/devices` lists device types. Pair phones and manage SMS and permitted network routing at `/settings/devices/mobile`. Pair Macs and manage local processing at `/settings/devices/computer`. Use the shared device routes for all links. The Mac companion checks the exact pairing URL. Update older clients before new pairing.
- **Website** tools are grouped in the CRM sidebar. Publishing manages the public address and availability, and Homepage, Pages, Blog, Menus, and Appearance each have a direct link.
- **estio.co public pages** are the platform Location's builder site; app paths are listed in `lib/auth/estio-public-site-policy.ts`. Seed them with `scripts/seed-platform-site.ts`.
- **substo.com public pages** are the substo platform Location's builder site (reserved website slug `substo`, one platform Location per realm). `/` and site paths (a page slug, `/blog`, `/sitemap.xml`) that are not app routes are rewritten to `/sites/substo`; `/sites/substo` itself is 404. Rules: `substoPlatformSiteRewrite` in `lib/auth/host-routing-policy.ts`. Seed with `scripts/seed-platform-site.ts --realm substo`.
- **Customer websites** publish at their active, verified canonical domain. Substo rechecks the hostname and owning Location before rendering. Old Substo links under `/sites/<slug>` redirect to that domain. Without a verified destination they return 404. Publishing settings keep platform domains fixed and customer domain changes use the existing verification and provisioning flow.
- **Platform administrator access:** a `PLATFORM_ADMIN` (Estio realm, not impersonating) opens every Estio Location as `ADMIN` with `access: "platform"` (no membership row), and keeps real role and scope where they are a member; `sessionLocationsFor` in `lib/auth/active-location-policy.ts` decides this, each platform open is written to `PlatformLocationAccessAudit`, and a banner shows it. The Substo realm is unchanged. Platform and DearBuild require an Estio application host and deny impersonation.
- **Platform navigation:** Open `/platform` from the CRM dashboard. Platform has its own menu and requires no active Location. The same links appear in the mobile menu. Back to app reads the tab’s last product and defaults to CRM. The six old `/admin/platform` page addresses redirect after authorization. DearBuild retains its own navigation and returns to `/platform`.
- **Credentials** (passwords, OAuth tokens, webhook tokens, API keys) are only in the encrypted settings store (`SettingsSecret`), never in plain columns: [where credentials live](credentials.md).
- **Video editor:** `video-editor/` is the native macOS editor (Swift) for both apps, kept in this repository since 2026-10-29. It is not part of the web build or deploy. Studio will link content items to editor projects through the paired Mac companion. The old `~/Projects/Substo` folder is retired; its code is on GitHub (`substo/substo-studio`, branch `archive/final-local-state`).
- **Hosting:** Hetzner + Caddy + Cloudflare. Deploy only with `deploy-local-build.sh`, which accepts only the clean committed canonical tip, verifies production ancestry, holds the server lease, builds and runs `prisma migrate deploy` before cutover. Never Vercel.
- **`release/studio-go-live` is the canonical integration branch.** Only its clean current remote tip can deploy, and it must contain the server manifest revision. Use the dedicated integration checkout; task worktrees merge first. See [release workflow](release-workflow.md).
- **Platform sign-ins** (Google/YouTube and others) are OAuth connections owned by the person's account, at `/settings/connections/social`. No cookies or passwords are imported. Long term, a local Mac app will route these sign-ins through the user's own network, so platforms see the user's location, not the server's.

## How we work

- **Ask before building** when anything is unclear. Write down the decision here, then build.
- An orchestration conversation plans and checks the work. **Sub-agents implement**, one task each.
- Keep changes small, and reuse what exists. Use no new parallel systems.

## What we learned

- **Guessing created parallel systems.** Early slices built:
  - standalone Studio workspaces with their own members and invite links;
  - Location creation from Studio;
  - workspace IDs in URLs;
  - a separate Substo website editor;
  - separate CRM and Studio headers.

  All of them were later removed or merged. Each came from guessing at an unclear point instead of asking.
- **Same thing, same name.** The confusion between location, brand, workspace, company and tenant came from having several names for one thing. The fix is one name, used everywhere, including in the backend.
- **What was worth it:** separate logins on one shared database. It is done, and doesn't need more work.
- **Keep docs short.** Long progress logs hid the current state. Update this page when a rule changes, and update the current status page.

## Current work and release

Read [current-status.md](current-status.md) for the deployed artifact, acceptance limits and next three tasks. This page owns architecture and decisions; the status page owns tasks and completion evidence.

**No legacy compatibility:** this is early development with no users. Studio uses `/studio` and clean subpaths with the active canonical Location. Retired workspace URLs and preference protocols have no compatibility contract. Preserve actual content, media keys, immutable provenance, recovery mappings, frozen dumps and tested recovery safeguards.

### WhatsApp linked accounts and STO

Both editions use Settings → Connections → WhatsApp → Linked phone for account linking. Each Location has its own WhatsApp session. Substo permits manual linked-account text replies for visible conversations. Recheck the sender, recipient, account and outreach restrictions in the worker. Keep the general multi-channel send action restricted.

Settings → Devices → Mobile controls the network for a WhatsApp assignment. Existing assignments use the phone only. A direct Location administrator can select their own paired Mac and allow server fallback for one authorized assignment. The Mac needs a companion that reports STO support. The gateway tries the computer, the mobile device and finally the server. An administrator can omit the Mac. WhatsApp sees the active network’s IP. A server route does not prove device traffic.

Use one gateway lease and one protected browser. A lost link closes the affected streams. Never replay a send on another network. Clear route verification when switching. Wait for 30 seconds of stability and a ready session without pending send proofs before returning to a preferred device. Keep Studio and Trends traffic separate.

A scope expiry, missing permission or revoked device stops routing. Server fallback cannot override those checks. Test access lasts at most seven days and never renews automatically. Without an authorized scope, the gateway and bridge can stop. Check the deployment state in `/home/martin/.deploy-state/device-egress-status`. A deployment does not authorize a new Location.


## Older docs (history and evidence)

- `substo-crm-design.md`: original decisions and slices.
- `crm-realm-identity-rollout.md`: identity migration runbook.
- `crm-studio-tenant-context-plan.md`: tenant context research; its routing and logo advice is superseded.
- `shared-website-parity.md`: website reuse audit.
- `studio-implementation-progress.md`: per-slice log.
- `studio-audit-continuation-handoff.md`: original Studio audit.

## Private Build workspace (live)

`/admin/platform/build` reuses Estio's PLATFORM_ADMIN gate and denies impersonation. BuildNode/BuildEdge hold one shared source/product map; approved intent stays separate from scanner observations. BuildJob owns only new `estio-build` proposals and scoped review-endpoint approvals; BuildControl holds pause, approved subscription profiles and worker/capacity observations. No Atlas delivery work is claimed or migrated. PostgreSQL claims serialize under one advisory lock, and expired writers require explicit stopped-writer recovery. The Mac connects outbound with separate worker credentials; the hosted app never executes development shell. Setup, adapter boundary and acceptance limits: [Build workspace](build-workspace.md). Production migration and Build deployment completed 2026-11-03. The Mac LaunchAgent is connected; the queue remains paused with empty model profiles and daily grant off. See current status for release evidence.

Full explainer: [Software factory](software-factory.md).

**Direction (owner decision 2026-11-03): remove friction, move toward autonomy.** Build is the ledger and dashboard; T3 Code threads are the executor (like Archon in Cole Medin's ai-software-factory). The system decides whatever it can, such as task difficulty, model choice, routing and fallback, using zero-token deterministic rules. The owner approves which models may run, gives feedback, and keeps the gates for irreversible or outward actions (merge, deploy, spend). No independent second reviewer runs (low-token mode). Before adding any owner-facing control, check whether the system can decide it. The target is an autonomous loop: daily review proposes, policy approves bounded work, T3 threads implement, and the owner reviews the branch and gives feedback.
