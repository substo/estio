# Knowledge Phase 5 project overview and positions

The existing Learn project overview control reads one registered branch on the paired Mac. Companion 80 advertises `knowledgeProjectOverviewVersion: 1`. Migration `20261219252000_knowledge_v2_project_overview` requires this capability for overview leases. Release integration must pair the migration with the companion update.

## What the overview covers

- Git tree metadata supplies the areas, route paths, file identities and relevant configuration. The agent reads selected redacted excerpts and resolves static JavaScript and TypeScript imports to permitted files. The overview keeps the tree, text cache and conversation locators on the Mac.
- The agent compares those excerpts with approved Knowledge. Product, architecture and area proposals go to the existing Statement review. Git line citations retain the commit, blob and original line range. An authorized comparison can also cite a deleted path, with its prior blob and both commits.
- The first history pass looks at up to 24 first-parent commits. Incremental history, areas and net file changes have separate pages. A saved history offset resumes within the same pair of commits. A new pin compares from the last fully covered commit.
- Conversation discovery reads recent T3 Code, Codex or Claude Code metadata from recognized storage locations that the owner selected. It requires the registered checkout and branch. It uses a 180-day window and a bounded candidate list. Area links use an authorized working directory or an explicit title path. Native IDs and storage paths stay local. Titles can help select exchanges later.
- Successful completion saves reviewed area positions and any examined history pages in the same transaction as the outcome. It keeps existing topic cursors. The branch commit moves after area and history coverage finish. A revoked or failed lease publishes no progress. The metadata fingerprint tracks overview discovery only. An unchanged completed overview needs no model turn.

## Verification

- All 76 focused tests passed. They use disposable Git repositories and fake provider responses. They cover 72 areas, 352 changed paths, 26 incremental commits, exact redacted line positions, revoked scopes and unchanged runs. A missing blob leaves metadata pagination usable. Tests also cover dependency consumers, file deletion, rewritten ancestry, and metadata location, branch and provider checks.
- All 57 rendered Knowledge tests passed. They exercise existing Review, Source and evidence surfaces. The project dialog shows the saved scope and remaining coverage. The topic menu uses the shared adaptive refresh.
- The disposable PostgreSQL 17 and pgvector routing suite passed. The project fixture checks cursor publication, completion replay, grant revocation and owner review. It checks both an exact line citation and an exact removal position after Keep.

The TypeScript check reported no diagnostics in changed modules. The repository still has TypeScript errors elsewhere.

## Next slices

- Use `openProjectSnapshot` and its checked file, comparison and history methods under the registered grant. Use `planProjectOverview` or `indexProjectConversations` to resolve opaque conversation IDs locally. Recheck the provider, storage location, branch, root, grant and lease before opening any selected exchange. Topic learning owns separate whole-exchange positions and authority decisions.
- The overview records dependency positions for a bounded set of entry files it examined. Dynamic module resolution and relationships outside those files can need a topic pass. A rewritten history can remove the authority to read a prior Git tree. An unsupported removal stays open for review.
- Phase 5.3 and 5.5 still own whole-exchange selection and evidence authority. Phase 5.6 owns external read-only access. Local-only scopes still wait for supported project model dispatch.
- Release integration owns the full build, migration rollback rehearsal, paired Mac and signed-in checks. This slice uses synthetic inputs and makes no live model calls.
