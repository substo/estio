# Studio Trends Phase 5

Phase 5 connects real browsers and devices to Trends and adds optional processing. See the [product plan](studio-trends-plan.md), the [delivery order](studio-trends-delivery.md#phase-5--connect-real-browsers-and-add-optional-processing) and the [Phase 4 handoff](studio-trends-phase4.md#phase-5-handoff).

Status: in progress. Nothing in this phase is enabled in production. Every new switch defaults off.

## Integration base

Branch `t3/studio-phase-five-delivery` fast-forwarded to Phase 4 `9c48581bf681d7d515cd14e39134eb01dd9de5b3`. That commit already contains canonical release `73857a903b90acecee1841be547ab0200fde68a9`. Both histories are preserved with no merge commit.

## Rules for every subtask

- Work only in this checkout. Own only the files your subtask lists. Do not edit another subtask's files unless the brief says so.
- Read `AGENTS.md`, `documentation/how-the-app-works.md`, `documentation/current-status.md`, `documentation/ui-design-principles.md`, `documentation/ai-workflows.md` (when AI or processing changes), the Trends plan, delivery and Phase 1–4 documents. Follow `video-editor/AGENTS.md` and `SIMRelay` guidance for native code.
- Estio and Substo share one code path. Scope every read, write, key, queue and cache to app, Location and Account. Derive the actor from the server session or device credential. Never trust a client claim of provider permission.
- Preserve WhatsApp and SMS device grants, the WhatsApp gateway listener, the existing Studio YouTube egress listener and iPhone interactive sharing. Mac transcription pairing is not a browser or relay grant. SMS pairing is not network authority.
- Never export or copy personal browser cookies or profiles. Never inspect unrelated tabs, private feeds or messages. Never bypass logins, challenges, consent or access controls. Collect only fields allowed by the Phase 1 capability register.
- No general proxy. No direct fallback when a route fails. Deny private networks, link-local, loopback and cloud metadata addresses. Fail closed.
- Keep cookies, credentials, page HTML and screenshots out of job payloads, logs and team results. Encrypt persisted session state. Erase it on revoke and disconnect.
- Keep existing API jobs independent of device availability. Browsing never imports or processes. Nothing publishes automatically.
- Use additive migrations in the `studio` schema, after `20261219302000`. Follow the Phase 2–4 pattern for `estio_app` runtime grants and security-definer reads. Migrations must apply with legacy roles absent and must be repeatable through the Prisma rehearsal.
- Tests use synthetic accounts and providers only. Database tests use a disposable PostgreSQL 17 cluster on a private Unix socket, `LC_ALL=C`, and explicit local `DATABASE_URL` and `DIRECT_URL`. Never read a shared `.env` database. No production changes, paid services, real credentials or real user sessions. Do not install on real devices.
- Before a full typecheck or build, run `python3 scripts/local-heavy-work.py status` and use `npm run typecheck` / `npm run build`. Prefer targeted `tsc` and focused `vitest` runs.
- Commit verified work with a clear message. Do not push. Record exact commands and results in this document under your subtask.

## Switches

All default off. Values are allowlists of Location IDs unless noted. Exact names are fixed by subtask 1 and recorded below.

## Subtasks

| # | Scope | Status | Model | Commit |
| --- | --- | --- | --- | --- |
| 1 | Device consent: grants, leases, stop and disconnect | pending | | |
| 2 | Mac companion: dedicated browser profile and Send to Trends | pending | | |
| 3 | Restricted relay: gateway listener, Mac and Android clients | pending | | |
| 4 | Cloud browser: isolated session bound to a device route | pending | | |
| 5 | Import and process: intents, evidence versions, Knowledge review | pending | | |
| 6 | UI: Trends processing dialog and device controls in both apps | pending | | |
| 7 | Proof, migration rehearsal and operator documentation | pending | | |

## Subtask records

Each subtask appends its record here: files, migrations, switches, commands, results and open gaps.
