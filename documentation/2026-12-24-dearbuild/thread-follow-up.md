# Follow pending T3 receipts in Chats

Local change for phase 4.2, 24 December 2026.

Open **Chats → T3 follow-up**. The list shows closed tasks without a confirmed settlement receipt. When the Mac confirms settlement, the row leaves this list. The original task stays in **All chats**. A protected thread stays on the list with the reason that the Mac reported.

The [list](../../app/%28main%29/dearbuild/owner-chat-pages.tsx) checks the selected edition and page every 12 seconds while it contains pending receipts. Each check waits for the previous read to finish. The check window lasts 135 seconds. A new page or owner snapshot starts a fresh window. Opening a task stops the list timer. The task detail has its own check.

The browser skips checks in a hidden tab. It drops a late response after navigation. A failed read clears the page and offers a retry. A denied session closes the private workspace. After automatic checks stop, open the task to check its latest saved result.

Browsing cannot ask the Mac to change a thread. It cannot retry a settlement or start a model request. The [existing settlement rules](../2026-12-23-dearbuild/thread-settlement.md) still apply.

## Verification

At `384c099a4`, the [phone test](../../app/%28main%29/dearbuild/owner-chat-follow-up.browser.test.ts) left two rows waiting after the server recorded one confirmed settlement and one pinned thread. The test timed out waiting for the pin label.

With the change, the 390-pixel phone view removed the settled row. It moved keyboard focus to **Chats** and showed **Pinned in T3** on the remaining row. The browser made the initial list request and one follow-up read. It made no further request during the next 36 simulated seconds. Stored chat records stayed unchanged. A second check covered a hidden tab, return to the Estio edition and owner revocation.

The [desktop test](../../app/%28main%29/dearbuild/owner-chat-settlement-pages.browser.test.ts) placed the pending receipt on the second page of 52 results. The check used the same cursor and edition. The list stopped checking at the time limit. No action ran on any thread.

Both tests used offline Chrome, a simulated sign-in, real private handlers and disposable PostgreSQL. The phone test submitted simulated Mac results through the real relay handler. The tests did not access the production owner session or a live T3 thread.

All 98 focused checks passed with zero skips. Strict TypeScript passed for the same 16 entries. The checks included the dashboard, application paths, closure after verification and push, publication, reopening and pin protection.

Run the tests in zsh with the repository dependencies and local PostgreSQL 17 tools available.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  3089
```
