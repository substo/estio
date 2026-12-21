# Follow a DearBuild release from a phone

## Owner controls

In Review mode, approve the plan and models first. That starts implementation and verification. **Push task branch** publishes the reviewed task commit to its branch. The separate deployment confirmation authorizes one request to the release keeper. A request alone cannot establish that the release went live.

Keep the task or **Work** open to follow the request. DearBuild checks the current release records once per minute for up to 45 minutes for that view. It skips checks while the page is hidden. It gives explicit actions priority. Pending model work and uncertain sends have their own recovery controls. A new task, edition or release selection can start a new check window.

- The open task checks its thread, last turn and exact approved commit. Work refreshes the visible feed when it contains a pending release. Work preserves an expanded task as its status changes.
- A dropped read can recover automatically. Three consecutive temporary errors, an invalid request or an unexpected turn stop the automatic check. A 401 or 403 closes the private workspace. No automatic check can request another release.
- An observed publication shows the release revision and time. **Refresh task** checks for later changes, including rollback. Historical publication and inclusion in the current Git history describe different facts. Neither establishes that the feature works.
- Work uses the latest successful action time for pending changes. Before the fix a change implemented at 11:00 and handed off at 13:00 showed 11:00 as the request time. The receipt for a matching publication takes precedence.

## Relay checks

The [relay](../../scripts/build/owner-chat-bridge.ts) checks the expected branch before releasing a deployment prompt and again after model setup. A synthetic branch change during prompt release reached the simulated T3 send before the fix. After the fix, the second comparison stopped it. A stopped request can have uncertain delivery status if the server already released the prompt. Never resubmit automatically.

The checks observe separate points in time. They cannot reserve a remote Git reference. The release keeper must still verify the approved commit and apply every canonical release guard. A new scope or failed deployment requires a new approval.

## Verification

The [phone test](../../app/%28main%29/dearbuild/owner-task-relay.browser.test.ts) uses Chrome at 390 px, the private handlers, PostgreSQL, the relay and a temporary Git repository. The test records the approved branch reference inside its own directory. A test executable handles only the expected remote lookup. All other Git commands have network transport disabled.

The journey uses one simulated T3 conversation and five turns. It checks the plan, one local edit, verification, branch confirmation and an explicit deployment request. A simulated release contains the real test commit through a parent link. A second observation returns to the original commit. The task retains publication evidence and shows the previous change outside the current release history. The base checkout stays unchanged. No Build job or Talk starts.

The longer [task journey](../../app/%28main%29/dearbuild/owner-chat-tasks.browser.test.ts) verifies that an open Work row updates without manual navigation or an extra turn. The [browser checks](../../app/%28main%29/dearbuild/owner-chat.browser.test.ts) cover lost replies, replacement turns, manual refresh races, expiry and access loss.

These checks simulate sign-in, T3, the remote branch, release records and rollback. No actual push, release request, production database write or Mac installation took place. Live acceptance requires the updated web application and relay.

At `4c3576956`, all 52 checks passed with zero skips. The runner generated five private Prisma clients. The existing Prisma `SetNull` warning remains. Strict TypeScript passed for 172 changed files and their imports. That check excluded `instrumentation.ts`.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-chat-journey}.browser.test.ts lib/build/owner-chat.db.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```
