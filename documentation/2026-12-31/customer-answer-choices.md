# Choosing an approved answer in Conversations

On 31 December 2026 we tested Estio and Substo in Chrome. We started inside **Next steps** with **Customer answers** available. The member needed the second topic, **Opening hours**. A separate administrator had approved two topics. The member reviewed the text before copying it.

| Input and viewport | Native menu | Studio choices | Server reads per successful copy |
|---|---:|---:|---:|
| Touch, 320 × 640 | 4 modeled taps | 3 taps | 3 for each |
| Keyboard, 1280 × 640 | 4 keys | 4 keys | 3 for each |

Both editions gave the same results. The native phone path opens the dialog, opens the menu, selects a topic and copies. Playwright selects the OS item by value. The comparison counts that selection as one tap. The keyboard baseline uses Enter, O, Tab and Enter. Studio choices use Enter, Tab, Enter and Enter. The test measures input count and server calls. It does not measure network latency, comprehension or conversion.

## Decision

Use [Studio choices](../../app/(main)/studio/_components/a2ui-view.tsx) inside the private [answer dialog](../../app/(main)/admin/conversations/_components/customer-answer-lookup.tsx) for one or two short topics. More options would add keyboard stops. We chose a 60-character label limit to keep the picker compact. Longer labels, larger lists and an unavailable catalog retain the native menu.

The [parser](../../lib/studio/a2ui.ts) sees only a fixed application template. The renderer displays topic names as text. A choice identifies a topic in the current revision. It never submits a chat message. The [server action](../../app/(main)/admin/conversations/customer-answer-actions.ts) checks access and approval when listing, selecting and copying.

The approved case copied exactly the public text. No private marker appeared. Both controls gave a staff handoff when no collection was approved. Revocation during the final check prevented copying. A topic and answer containing a fake confirmation component remained plain text. The existing draft survived. These tests give no evidence that another model call would improve this task.

The [DearBuild record](../conversations-acceptance.md) lists the applicable customer-answer decisions and original feedback for both editions. The direct context lookup returned partial coverage.

## Repeat the check

Run from the task checkout with Chrome installed. The [comparison](../../app/(main)/admin/conversations/customer-answer-choices.browser.test.ts) mounts the actual dialog with application styles. It uses the production actions with simulated authentication, storage, conversation checks and clipboard. The baseline makes the catalog unavailable. The companion tests exercise longer labels, delayed work and revision changes. No provider, production database or real customer participates.

```sh
NODE_ENV=test DATABASE_URL=postgresql://localhost:1/conversations_fixture \
node_modules/.bin/tsx --test --test-concurrency=1 \
  'app/(main)/admin/conversations/customer-answer-choices.browser.test.ts' \
  'app/(main)/admin/conversations/customer-answers.browser.test.ts' \
  'app/(main)/admin/conversations/customer-answer-actions.test.ts' \
  lib/studio/a2ui.test.ts
```

All 15 checks passed.

Estio recorded `direct-rule-d1c96a29-4a77-4fc5-88d4-a01cd81f1f73` v2 and `direct-original-d1c96a29-4a77-4fc5-88d4-a01cd81f1f73` v1. Substo recorded `direct-rule-667e7700-b2e6-491b-8a3e-3a71476acec3` v2 and `direct-original-667e7700-b2e6-491b-8a3e-3a71476acec3` v1.
