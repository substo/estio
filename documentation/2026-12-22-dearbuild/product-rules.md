# Owner decisions and goals in Product

22 December 2026 · Private pilot candidate · Default off

## Record a rule

1. Open Product. Select the confirmed feature or process. Choose Estio or Substo for a shared record.
2. Select **Add decision or goal**. Choose the type and write the instruction and reason. Exclude private and customer information. Approved text can enter future AI requests.
3. Select **Review decision** or **Review goal**. Check the name, edition, revision, text and reason. Select **Edit** to make changes.
4. Approve the entry once. Select **Done**. Open **Decisions and feedback** to inspect the original feedback and the accepted revision.
5. To correct your own entry, select **Correct decision** or **Correct goal** on its current revision. Compare the old and new terms. Select **Approve correction**. The earlier acceptance stays in history with the number of the active revision.

In Chats, an answered question linked to a current Product revision offers the same blank editor. No question, answer or private comment is copied. The editor uses the conversation edition. An older Product revision cannot open that shortcut.

A general question can show a suggested match. Open **Guidance used** to check the sources. Select **Select suggested product** to open its edition in Product. This changes the context for an unsent question. The text stays intact. The original conversation keeps its original scope. No rule, task or new conversation starts from this selection.

If the reply is lost, use **Check receipt** in the same editor. This action can only read. If you have closed the editor, use **Check approval** while that editor is still mounted. After navigation or a reload, check **Decisions and feedback** before creating another entry. A missing receipt is not evidence that a write failed.

A correction can stop an earlier plan. [Compare the changed rules](../2026-12-21-dearbuild/task-questions.md#compare-approved-rules-before-replanning) before requesting a revised plan.

## Save a rule during plan review

Use **Add decision or goal** on Home or in Chats. The plan must identify one confirmed product in the task edition. Check the product name and revision in the dialog. The form starts blank. Write only the guidance you want future tasks to use. For a change to this task alone, use **Request changes** instead.

Approving a rule records project guidance. It grants no permission to edit, push or deploy. Select **Done** to recheck the plan. A changed rule removes the previous implementation approval action. Check the comparison, update the plan and review its steps again. If the read fails, check the latest task before continuing. Shared rules and incomplete sources can still hold the revised plan.

This shortcut uses the existing owner rule permission. It stays hidden on unlinked plans, advisory matches and outdated records. For an unclear request, [choose a product before edits](../2026-12-21-dearbuild/task-questions.md#choose-a-product-for-an-unclear-plan).

The [Chrome journey](../../app/%28main%29/dearbuild/owner-plan-rules.browser.test.ts) saves a new goal during plan review. Preview leaves the journal unchanged. Approval adds three events and sends no prompt. The comparison shows the new goal. The owner requests a revised plan in the original conversation. Its prompt includes the goal. The revision waits for separate implementation approval.

## Preview the AI briefing

Check **AI briefing preview** before you approve a decision, goal or correction. It uses the selected product and edition. It does not call a model or save a draft.

- If the rule fits, a later request still checks the current product, permissions, approved records and work.
- If the rule would be omitted, review the text and reason for private details, instructions or excessive length. Edit the draft before approval.
- A new rule can displace an existing rule. The preview shows the number of other approved rules that would be missing. Each journal contributes at most eight complete entries. The prompt has its own byte limit.
- Approval pauses if the three new events would exceed the [search limits](../2026-12-19-dearbuild/briefing-search.md#bounds-and-tradeoffs). Each journal permits 512 events. The edition search permits 4,096 applicable events, including shared history. The editor keeps the draft open. Shortening a sentence does not free an event.
- When the shared journal has an approved rule, an edition rule can put tasks on hold. [Review both sets together](../2026-12-21-dearbuild/task-questions.md#review-shared-and-edition-rules-together) only if the task can meet all the rules.

The [preview](../../lib/build/pilot/rule-impact.ts) inserts the proposed acceptance into an in-memory copy in stable record order. It uses the same original feedback, revision numbers, citation lengths, filters and active work as an explicit briefing. Only the proposed entry’s status, shared rule indicator and other omission count return with the draft. The preview cannot predict a future search match or prove that a model will follow a rule.

## Access and storage

The existing private Estio pilot setup POST handles three new actions. The page and handler require all three server settings.

- `DEARBUILD_OWNER_LOOKUP_ONLY=1`
- `DEARBUILD_OWNER_PILOT_SETUP_ENABLED=1`
- `DEARBUILD_OWNER_PRODUCT_RULES_ENABLED=1`

Enabling the last setting grants a new write capability. Keep it off pending owner authorization and signed-in checks. Remove it to stop new writes and receipt checks. Existing approved rules stay in history and continue to guide future requests. No migration or worker change is required for this feature.

The handler validates the existing session, sole active pilot owner, Estio administrator, target name, kind, ID, revision and edition. The owner supplies up to 4,000 characters in each field. The request accepts no chat, approval or comment reference. The server does not accept a shared target. Pilot proposals and private comment submissions retain their separate approval paths.

- `review-rule` reads the edition journal and applicable shared journal under the project and subject locks. The review version covers the owner, account, draft, journals and briefing impact. The server checks that impact again before writing. A changed review requires a fresh comparison.
- `approve-rule` checks the same facts again. A single transaction appends the original feedback, proposal and acceptance. A correction appends feedback, edit and supersession. Each operation uses an immutable request ID. The server rechecks available history space before new writes and access before commit. If a different feature used the remaining space after preview, the server refuses the new approval. The owner can still check an existing receipt.
- `check-rule` validates the complete original request and all three committed events. It reports whether the acceptance remains current. A profile change invalidates a pending approval. A fresh authorized session with the same membership can recover a committed receipt.

The [handler](../../app/api/build/pilot-setup/route.ts), [store](../../lib/build/product-memory-store.ts) and [browser contract](../../lib/build/pilot/rule-api.ts) use the existing memory journal. No new implementation, delivery, deployment or AI permission follows from a rule.

## Local verification

The [owner journey](../../app/%28main%29/dearbuild/owner-product-rules.browser.test.ts) uses disposable PostgreSQL, Chrome at 390 and 1440 pixels, real private handlers, simulated sign-in and synthetic relay replies. It forces an insert failure, races identical approvals and reads earlier receipts after correction. The phone recovers a lost reply. The desktop corrects the goal. The test checks edition separation, both original citations, denied access, unchanged chat links and zero work orders. The prompt for a fresh general question contains the corrected decision, reason and goal. The test verifies the model input only.

Run the committed journey from the task checkout with the local heavy work gate.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/owner-product-rules.browser.test.ts'
```

At `0a08af635`, all 187 checks in 23 test files passed without skips. Strict TypeScript passed for 271 changed files and their imports, excluding the root instrumentation entry. An earlier dashboard run timed out during the transition from Saved comments to Settings. The rerun passed alone. The fixture now waits for the dialog to close. Both the 169-test and 187-test runs passed after this change. Live access remains unverified.

## Check the source in Playbook

Open **Playbook** and select **View reason and feedback** below a recent decision or goal. The owner sees the reason for the accepted revision and its original project feedback. If both texts and reasons match, the view states this once. Private Library observations stay separate.

The Playbook request can include `x-dearbuild-playbook-sources: v1`. The response adds the confirmed Product target, journal position and accepted revision to each supported rule. The list omits the private author, record IDs, original feedback and reasons. Older clients receive their existing response.

Opening the source uses one authorized Product memory read at the saved position. The browser checks the target, revision, accepted time, type, text, active status and feedback reference against that snapshot. A correction after the list loaded can prevent display. Select **Refresh** to read the new list. An already open result is a snapshot. Close and reopen it to check again. Changing editions closes the source. Reading requires no permission to edit.

The final Playbook run on `6f6a34bcf` passed all 187 checks in 23 files with zero skips. Strict TypeScript passed for 273 changed files and imports, excluding root instrumentation. The phone journey held an earlier list during a correction, withheld its obsolete reason on open, refreshed to revision 4 and cleared the source when the edition changed. The handler test confirmed the legacy list shape and rejected a different edition in the source target.

The [compiled listener test](../2026-12-21-dearbuild/full-application.md#owner-rules-and-playbook-sources--22-december-2026) exercised anonymous requests. It made no production calls.
## Verify the briefing preview

At `cbd7a7ba2`, 210 checks in 28 files passed with zero skips. They used five isolated Prisma clients. Strict TypeScript passed for 282 changed files and imports, excluding instrumentation.ts. These checks overlap earlier runs.

The [owner test](../../app/%28main%29/dearbuild/owner-product-rules.browser.test.ts) tried a draft with an email address. Chrome showed the warning before any approval. Editing the draft restored the preview. A second preview used 3,000 three-byte characters to check the byte limit. Both previews left the database unchanged.

The test then approved eight short Substo entries on a disposable database. It tried two possible ninth entries. A later record ID left the new rule out. An earlier ID displaced another active rule. Neither preview added an event. The [scope test](../../app/%28main%29/dearbuild/owner-scope-review.browser.test.ts) checked that the shared rule warning returned without copying shared text into the approval response.

Run the focused checks from a clean candidate checkout.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-scope-review,owner-product-rules,owner-plan-rules,owner-chat-tasks,owner-linked-work,owner-approval-recovery,pilot-setup,product-overview,one-library-story}.browser.test.ts 'app/(main)/dearbuild/plan-rule-comparison.test.ts' lib/build/{*briefing*,*memory*,owner-lookup.db,owner-chat.db,owner-panels.db,review-guidance-service.db,review-guidance-http.db}.test.ts
```
