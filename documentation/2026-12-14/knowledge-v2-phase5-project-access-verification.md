# Knowledge Phase 5 project access and snapshot foundation

Work in the active `knowledge-v2/orchestrator` checkout. Migration `20261219251000_knowledge_v2_project_access` and Companion 79 form one release unit.

## Verification

- All 48 focused tests and 57 rendered Knowledge UI tests passed. Changed-module type checks passed. The focused tests used disposable Git repositories and scripted device/provider responses. They covered two checkouts named `orchard`, committed, staged and dirty versions of one file, multiline key redaction with line positions, exact quote anchors, exclusions, symlinks, branch movement, deletion, rewritten ancestry, checkout replacement and revocation before and after the first read.
- The disposable PostgreSQL 17 and pgvector routing suite passed. The new assertions cover stale claim and lease contracts, wrong checkout, device, subject and lease, revoked root permission, local-only registration, one authorized proposal and its saved evidence, and a direct project tool request from Library intake. The map cursor commits with successful intake completion.
- The CLI tool inventory and prompt capture checks cover ordinary intake, watch, topic, setup, paste and project scopes. The procedure uses no real provider or user repository.
- The signed-in UI, paired Mac, combined build, deployment and real project acceptance remain for phase integration. The standalone MCP entry point and legacy working-tree feature-card execution are disabled. Existing saved evidence remains available.

## Interfaces for the next slices

- Use `projectSourcePolicy` and `projectAccessGrant` in `lib/studio/knowledge-agent/project-policy.ts`. The policy stores exact root and ref, allowed and excluded paths, provider consent, conversation locations and providers, and learning preferences. The typed subject source holds the registration and cursor. A new device setup version requires a fresh project grant.
- Authenticate each project tool through the existing device command. The internal `project_access` operation binds the first accepted commit to the active lease. Model tools cannot call it. Read from `openProjectSnapshot` on the Mac. Its `compare` method returns bounded path and blob changes between an ancestor and the pinned commit. It signals a rebuild when history is rewritten. Read excerpts through the same snapshot reader.
- Extend this grant for Learn this topic, incremental overview and conversation collection. Check the saved conversation locations and providers before opening their files. Add whole-exchange cursor handling in the next slices. A local-only policy saves the scope and starts no job. Add a supported local model route before running it.
- Phase 5.6 replaces the disabled external MCP executable with scoped authentication. The paired device endpoint remains private to the companion.
- Drain the previous companion before release. Version 77 cannot receive new Knowledge agent leases after migration, and old unfinished grants cannot read or complete. A server fence cannot retract bytes an older companion already sent. Restart the idle companion with version 79 after the canonical release. Version 78 was a pending build.
