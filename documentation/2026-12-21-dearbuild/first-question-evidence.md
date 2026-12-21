# A first coding question with current evidence

The private supervisor can install one approved rule, the result of a dated Library check and references to related work. The original owner question follows the evidence. The [test](../../lib/build/new-conversation-sample.db.test.ts) captured the complete input of a local child process. It made no provider request.

The first conversation adapter remains disconnected from live T3. The Ask AI relay has its own authorization and task lifecycle. This change does not add a production login, a database migration, a web grant or a model call.

## What reaches the agent

The owner approves a specific feature revision and edition. A suggested match can return a pointer for owner review only. The supervisor checks the enrolled run, original owner intent and separate disclosure grant. It releases a prompt only if the second authorized read matches the staged bytes.

- Existing read permissions supply approved project guidance with both citations. They grant no additional disclosure.
- An optional `intent.sample` binds the active owner membership version and the exact signed [Library bundle](library-check.md). Both the independently observed owner intent and the grant must match. The receiving run must opt in with `librarySample`. A changed rule, different publication, expired sample or oversized block stops delivery.
- An optional `intent.work` binds that same membership version and one to eight exact work references. The receiving run must opt in with `workReferences`. Each item contains only the job ID, revision and stage. The server verifies all current plan links for this feature and edition. Partial coverage, missing references, additional work and changed stages stop delivery.
- Either option can be granted separately. A disagreement between the supervisor and child about the requested evidence stops the exchange before staging. The owner membership version, signed bundle digest, private feedback, job titles, discussion text and grant stay outside the prompt.
- The example rule requests separate sources. The measured result reused one source. The prompt flags the difference and preserves the original decision. A proposed job remains a proposal. Evidence never authorizes editing, spending or release.

## Prevent a second delivery

Use the [local ledger](../../scripts/build/first-question-ledger.ts) only on a trusted supervisor with Node SQLite. Provision it once in a new, private local directory. Use a canonical absolute path owned by the supervisor with mode 0700. Keep the directory out of repositories and away from the child process.

1. Call `provisionFirstQuestionLedger(directory)` during enrollment only. Record the returned generation independently with the trusted enrollment issuer.
2. Pin that value in `enrollment.ledgerGeneration`. Pass `firstQuestionLedger(directory)` as the supervisor binding's `ledger`. All processes for this enrollment must use the same local file.
3. Before waiting for the child's request, the bridge spends the grant, enrollment, run and thread in one transaction. The database holds only the generation and four separate digests per attempt. A collision rolls back the transaction. An interrupted or uncertain attempt remains spent.
4. Stop delivery if storage is unavailable or the generation changes. Revoke all outstanding grants before replacing storage. Verify the destination is still empty and obtain a fresh reservation and owner permission. Never restore an older copy of the same ledger as current.

A trusted local database cannot detect a rollback to a copied file with the same generation. It cannot synchronize separate Macs. Multiple hosts require a shared authority with atomic claims. An external verifier must still enforce continuous revocation and check the exact run at installation. The child can see staged bytes before release. Revocation can prevent installation but cannot recall those bytes.

## Verification

The [supervisor test](../../scripts/build/first-question-ledger.test.ts) runs competing processes. Exactly one claim succeeds. The test stops a winner with SIGKILL after commit and before response. A fresh process rejects the same claim. It also checks partial key collisions, missing storage, file replacement, unsafe permissions and links.

The PostgreSQL test checks authorization changes after staging, signed evidence withdrawal, work closure, release rollback and unchanged project records. Tests use synthetic authority, temporary keys, isolated data and an instrumented local child. The previous assigned-job tests retain their original startup and before-edit contract.

At `d1eeb7a7f`, 126 checks passed without skips. The isolated suite generated five private Prisma clients. It included the original pin-to-prompt Chrome journey, owner lookup, approval citations, work verification, earlier clients and assigned-job refresh. The focused TypeScript check covered 210 changed files and their imports. It excluded the root instrumentation entry and was separate from the earlier full build.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py lib/build/{new-conversation-sample.db,new-conversation-briefing.db,new-conversation-bridge.db,local-briefing-channel,local-briefing-bridge.db,briefing-pull.db}.test.ts lib/build/{agent-briefing.db,briefing-search.db,briefing-work.db,subject-briefing.db,library-check.db}.test.ts scripts/build/first-question-ledger.test.ts 'app/(main)/dearbuild/'{one-library-story,owner-library-sample}.browser.test.ts lib/build/{briefing-assignment-flow.db,owner-lookup.db,owner-chat.db}.test.ts
```
