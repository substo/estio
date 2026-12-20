# Saved comments to Estio guidance · 3.5f6

The [offline journey](../../app/(main)/dearbuild/guidance-owner-journey.browser.test.ts) mounts Workspace in Chrome at 390 × 844. The [owner bridge](../../app/(main)/dearbuild/offline-owner.test.fixture.ts) sends browser requests through middleware, the Saved comments handler and both [guidance handlers](../../lib/build/review-guidance-http.ts). The test injects owner access, synthetic keys and separate sharing, approval, proof and operator logins. PostgreSQL uses a disposable private Unix socket. The real release reader checks synthetic files against database admission.

- The owner opens a filed Estio Library original. The four fields start blank. The owner writes new project text and reasons. Sharing and review each require a preview and a separate confirmation. The browser loses both the first submission reply and the acceptance reply after commit. After fresh admission, each **Check receipt** reads the original again, sends the exact recovery request and returns the original receipt. No duplicate event, consent, issuance, claim or review appears.
- Of six submissions, the owner dismisses one, opens **Older proposals** and accepts the first. The [authorized briefing](../../lib/build/agent-briefing.ts) and its JSON line show only the accepted rule and review reason for Estio. They cite decision revision 2 and feedback revision 1. Substo gets no rule. Both editions exclude private capture and filing data, consent references, the dismissal and four pending alternatives.
- A correction blocks a stale acceptance. Removal blocks a stale share. Both return 409 and preserve accepted guidance. Revocation returns 403, removes the private Workspace and stops polling. The original, Product graph, control, launch, ticket, routing, job and conversation rows stay unchanged.

## Reproduce

Check `python3 scripts/local-heavy-work.py status`. Run the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) under `python3 scripts/local-heavy-work.py run typecheck`. Use the [publication runner](../../tests/dearbuild-publication/run.py) safeguards and its offline preload. Include the browser inputs and [offline Chrome flags](locate-saved-view.md#offline-verification). Generate only the current private client for the journey. Add the [pre-consent client](guidance-consent-storage.md#local-checks) from `85a7e224` for the review storage regression. Include the suites below, Workspace and middleware in strict TypeScript with no emit or incremental output.

```zsh
suites=(
  'app/(main)/dearbuild/'{guidance-owner-journey,guidance,compare-owner-journey,filing-owner-journey,filed-comments-owner-journey,library-owner,saved-comments}.browser.test.ts
  lib/build/{review-guidance-http,review-guidance-owner,agent-briefing,review-guidance-review}.db.test.ts
  tests/dearbuild-publication/restore.test.ts
)
node --import tsx --test --test-concurrency=1 --test-timeout=150000 --test-reporter=tap "${suites[@]}"
```

The test starts with a persisted synthetic capture. It simulates Clerk, Next request context and release identity. It excludes live sign-in, proxy and Next HTTP dispatch, actual agents, providers and deployment. The application routes remain disabled.

## Result

Staged code tree `333cfa94c66e35354b9da3bda35e13e67c09ed73` passed **83 tests with zero failures and zero skips**. Focused strict TypeScript 5.9.3 and Git whitespace checks passed. Only this record followed. The run used Node 26.6.0, Chrome 159.0.8154.108 and PostgreSQL 17.10. Both private Prisma 6.19.2 clients retained the existing `SetNull` warning. The runner removed the temporary archive and clients.

## Integration check

Local candidate `4c6c3048` combines the journey from `295c2a51` with the [routing preview](routing-owner-preview.md) and [guidance proxy](guidance-proxy.md). All 40 selected tests passed with zero skips. Strict TypeScript passed across 401 matching inputs. The temporary archive used the current and legacy Prisma clients, blocked external fetches, offline Chrome and disposable PostgreSQL. Prisma retained the existing `SetNull` warning.

The run selected the guidance, comparison, filing and filed-comment owner journeys. It also checked the owner routing status, preview contract, guidance HTTP handler and agent briefing. The test read the briefing directly. It sent no prompt to a live agent. The [trial audit](owner-trial-audit.md) describes the separate conditions for shared access.
