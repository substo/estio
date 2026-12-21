# Check a change in Work

Open **Work** and go to **Recent changes**. Use **Jump to recent changes** when the task list is long. Pending approvals stay visible. A compact list can offer **Browse history**. Use **Older changes** and **Newer changes** to move between pages. Refresh starts at the newest page.

Expand a row for the reason, implementation and checks. **Open task** retrieves the authorized conversation even when it has left the recent chat list. Opening a task starts no work. **Settings → How DearBuild works** explains the differences between a plan, a Product rule and an external report. This guide needs no successful status request.

## A failed check followed by a correction

A task can have several commits in one release. Each row keeps the original edit checks. Expand the row for the separate task verification when a matching result exists. A failed verification stays visible in the closed row. A successful correction cannot replace it. The status reports what the verifier returned. It cannot certify behavior on the live site.

The current browser requests `x-dearbuild-release-read: v2`. This includes the earlier read-only recovery for a lost deployment reply. It also lets Work display a verification result. A missing, older or mixed value omits the extra result. Existing request bodies still work.

The reader checks the next ordinal in the same conversation. It requires an answered verification with matching project, owner generation, account version, edition, initial base and commit. A successful verification that lacks the required child evidence is unconfirmed. A pending check, another plan, an older attempt or a different commit cannot supply a pass.

## Publication evidence

A local commit, a branch push and a request to release have separate timestamps. The time comes from the successful action in that conversation. Only a matching release or verified ancestry supports publication of a task. A later rollback can remove the task from the current release. It does not erase the earlier publication. A second publication has a separate row even if it shares a timestamp. It cannot inherit the original test results. A matching revision does not prove that the behavior still works.

The release keeper reported these historical production results in the owner thread. The descriptions in [owner-release-notes.ts](../../lib/build/owner-release-notes.ts) require a matching revision and build in the local release trail. They cannot create release evidence. Another build of a known revision gets a generic description unless separate evidence identifies it.

| Revision | Build | Change and original acceptance |
| --- | --- | --- |
| `c1f6aa6bd1d5ec033f450518ece523f3e7927e0e` | `uioJutnei93KFt8juWSSp` | Supervised tasks. The chat migration and service checks passed. |
| `1ea22d8c60710d1272b3afe37faef121f6f76453` | `CvWCQ3aT8l5eXHUuijIrM` | One plan and model approval. The private chat list and access checks passed. |
| `bc40a98efbd7e7c09313cee4443ef678bfa0670c` | `fF7ZE8Dw1JAXRVP-9n-Zd` | Link-based edition selection. The signed-in dashboard and private chat list passed. |
| `0eb3d98894f1eb9b2f003e03669774fb1b4b2779` | `5t44mfCZeNpgAW_yyyG24` | Separate Mac profiles and a Substo link to Estio Platform. Companion 115 and the relay both reported recent contact. |

See [Ask AI tasks](../2026-12-20-dearbuild/ask-ai-tasks.md) and [Mac connections](../2026-12-20-dearbuild/mac-connections.md). The first three releases changed DearBuild on Estio. The fourth affected both editions. None of these checks ran an AI task. The two older [dashboard acceptance records](../2026-12-20-dearbuild/owner-dashboard-chat.md) remain available independently of this catalog.

## Boundaries and verification

The compact summary considers the latest 96 answered implementation, push and release actions and at most 24 entries. The private owner chat action `changes` filters by edition before reading up to 512 successful actions. It checks project, owner, membership generation and current session. A page contains up to 24 changes. The first page reserves space for pending work. A digest binds subsequent offsets to the same owner, scope and results. A changed history invalidates the offset. The owner can refresh without sending a command.

The local trail stops at 128 releases or after its 300 ms traversal allowance. Missing ancestry and truncated evidence can limit the results. The screen identifies incomplete history. The API omits raw prompts and T3 thread identifiers. Generic platform entries remain in All editions.

The [browser test](../../app/%28main%29/dearbuild/owner-change-history.browser.test.ts) tested 390 px and 1440 px, keyboard navigation, five pages, an older Substo task behind 106 Estio tasks, an expired membership, a changed page and access loss. It used temporary release files, real handlers, simulated sign-in and disposable PostgreSQL. The [release tests](../../lib/build/release-evidence.test.ts) cover repeated publications and mismatched builds. See [release follow-up](release-follow-up.md) for the simulated relay, lost reply and rollback checks.

The following focused checks passed at `b51c408da` with 80 tests and zero skips. They used no live service.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

The seven dashboard cases passed again after adding the Settings guide. Chrome opened and closed the guide by keyboard at both widths with a failed Settings response. The guide caused no requests. A focused strict TypeScript check passed on 179 changed files and imports with a private Prisma client. It excluded the application instrumentation entry point.

## Recovery regression

The first recovery test reproduced a missing failed check. The original edit and its correction both appeared in the merged release. The reader returned only the edit report. The fix attaches the exact following verification when the browser requests it. It keeps older responses unchanged.

The rerun at `f88c82a6d` passed 81 checks with zero skips. This count overlaps the earlier run. The strict check covered 180 changed TypeScript files and their imports, excluding instrumentation.ts. The earlier full build used a different revision. The Prisma client still reports the existing SetNull warning.

```bash
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-recovery,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```
