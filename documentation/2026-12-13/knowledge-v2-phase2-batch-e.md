# Knowledge v2 Phase 2 Group E

Group E started at `2310de6f` with release `689dce45` in its ancestry. It adds Ask AI decision admission and completes review on the subject page.

## Ask AI and review

- A structured decision receipt identifies a settled decision by the author of the saved user turn. Completion checks current decision rights, the exact quote, the Location, the app and the expected revision. The citation keeps the author, server time and immutable message reference. Its author can open the original message. Subject and source learning modes govern admission. Conflicts wait for review.
- Answers still use exact saved claim tuples. Partial answers can identify the unsupported part of the question. Open disputes appear separately from accepted evidence. The reader checks access again when it presents a saved answer.
- Review keeps the topic rail, navigation and full-width diff. Edit saves an attributed revision with a literal headline, bullet and citation span. It supports text up to 1,200 characters. Edit and discussion drafts restore in the same browser session.
- Discuss with AI saves the proposal reference in the subject conversation. The companion can read that proposal and its accessible evidence. A discussion result cannot admit a decision.
- Skip records a replay key and suppresses a new receipt for unchanged paste input. Recent History shows applied and skipped decisions. Undo restores an earlier version only while the affected heads still match. Ask AI decisions use the existing notification queue and subject review links.

## Verification

- 148 focused, prompt capture, route admission and screen tests passed. The screen suite contains 48 cases. See `app/(main)/studio/(tenant)/knowledge/knowledge-screens.test.tsx` and `lib/studio/companion/knowledge-agent.test.ts`.
- The Studio routing suite passed on disposable PostgreSQL 17 with pgvector. It covered incompatible devices, exact decision replay, owner and designated member authority, ordinary and revoked member refusal, current access to a dispute, scoped discussion, correction, edit, unchanged Skip, stale Undo and the Edit/Keep race. It also checked the decision’s notification receipt. The suite released its cluster before the build. See `studio/tests/knowledge-phase2-review-assertions.sql` and `studio/tests/knowledge-phase2-review-race.sh`.
- TypeScript passed for the changed production and test files and their imported dependencies.
- `npm run build` passed and generated 110 static pages with the release environment and local database placeholders. Both paths share the APFS volume. At 15:58:40 UTC, preflight measured 33.56 GB free against a 32.88 GB threshold. The lowest observed free space during compilation was 25.89 GB. At 16:03:52 UTC, the volume had 28.29 GB free. The compiler reported the existing protobuf dependency warning.

## Production migration rehearsal

The applied ledger left 11 pending migrations, from `20261219220000` through `20261219230000`. The first rehearsal hit the one-second lock timeout. A fresh connection confirmed rollback. The retry ran all 11 in order inside an outer transaction. The database reported 420 citation snapshots, zero quote mismatches, zero answer turns and zero owner decisions. After rollback, a fresh connection verified that the schema checks and migration ledger matched the baseline. The retry used the same one-second lock timeout and a ten-second statement timeout.

## Acceptance limits

The tests supply synthetic model receipts. Live decision classification, signed-in phone and dark mode review, real keyboard focus transitions and header notification interaction remain for the production acceptance run after F. New turns require the version 2 answer capability on the running companion. This batch is a release integration only.
