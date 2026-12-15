# Knowledge subject removal with work history

15 December 2026. A forward migration extends the subject archive to include synthesis history and subject-owned command receipts.

- A device synthesis job uses the `brand_profile` ledger slot. The job and review must agree on the synthesis mode, prompt version, and snapshot. The snapshot must name a topic in the subject.
- The archive checks command receipts against the subject, topic, proposal, original, watch, answer, update, or job that the writer validated. An answer across all subjects stays outside the archive. A mixed reference, an unrelated review, a running job, or a paid dependency can block removal.
- Restore retains the original reviews, receipts, pending proposals, editorial observations, and immutable Statement history. It cancels previously queued work. The restore trigger uses the existing exact-row transfer check to avoid generating editorial observations from saved edits and Undo.
- Permanent removal clears the archived work and receipts. Studio keeps scrubbed job keys where usage accounting requires them. It keeps independent Library originals and retains citations for purged pasted originals during the restore window.

The SQL fixture uses a synthetic paired device and the normal application functions for setup, setup decisions, topic rename and Undo, paste intake, review edits and Undo, watched source controls, scoped Ask AI, and summary refresh. Its summary runs include success, stale completion, failure, and retry. It checks stale previews, mixed references, an unrelated brand profile, all-subject Ask AI, active jobs, and a synthetic paid receipt. It exercises Bin, Restore, Delete forever, and exact citation lookup after paste purge.

The Prisma fixture checks setup receipt replay after restore, verifies that the restored job stays cancelled, and exercises Delete forever through the application adapter. All inputs were synthetic. The live preview and release remain with the coordinator.

## Results

- `bash scripts/test-studio-ai-routing.sh` passed 140 Node tests and all SQL assertions on PostgreSQL 17.10 with pgvector 0.8.0.
- The focused Knowledge screen, Bin purge, and saved transcript citation run passed 73 tests with `tsconfig.jsx-test.json` and Node module mocking.
- Strict TypeScript passed for the 40 changed entries, their imports, and two repository declaration files. `git diff --check ae735daa` and the routing script syntax check passed.
