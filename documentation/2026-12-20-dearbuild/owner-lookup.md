# DearBuild owner lookup trial

20 December 2026. Private read-only release for the [owner trial](../dearbuild-implementation-plan.md#first-owner-trial). The local [Product interface](owner-lookup-ui.md) checks the first response before opening the trial or the normal workspace.

## Release controls

The owner authorized one pilot membership. Migration `20261220110000_dearbuild_lookup_owner` counts all Estio platform administrators, including unlinked accounts. It enrolls the sole administrator once, only with a Clerk ID and no previous pilot memberships. It leaves a missing or ambiguous owner, or a previous revocation, untouched. It creates no sample data. An empty Product list is valid. Do not copy fixture decisions to production.

Set `DEARBUILD_OWNER_LOOKUP_ONLY=1` in the canonical production environment before fingerprinting. Verify that write switches and agent credentials remain off. Check the owner view after sign-in. Check denial for a signed-out request. For emergency closure, set the value to `closed` and redeploy. Removing this setting restores the normal operator API.

## Server boundary

`DEARBUILD_OWNER_LOOKUP_ONLY` is a private server setting. Absent or `0` preserves normal behavior. Only exact `1` selects lookup. Any other configured value closes the interactive API. Requests cannot select a mode. The trial does not require either full owner switch. Leave identity, memory writes, Review, filing and sharing off.

Each trial request requires an active Clerk session token without an actor, the Estio administrator account and an unrevoked `OWNER` membership in `estio-pilot`. The server chooses the project. Every qualifying owner can read both editions and the original direct history, including drafts by other authors. Review the audience and prose first. A Location role supplies no authority.

The server checks the original request headers and session around account lookup, after successful body parsing and before returning a result. It compares the account row version and membership `reviewVersion` using fresh locking reads. A changed or replaced binding invalidates the response. The ordinary readers retain their own transactional checks. This cannot detect a Clerk revocation invisible to request authentication, or a change after the final check. No new grants or schema changes apply. Check existing serving permissions, including row locks.

The trial denies normal operator and Design access, identity confirmation, process assignment, filing, Review, Talk, Start, queue commands and other memory actions. The administrator page shell still uses its existing gate. The API supplies no workspace snapshot, automatic archive, worker settings, transcripts, unscoped job links or files.

**Stop and verify workers and delivery independently before any trial.** Queue pause alone is insufficient. Lookup and invalid settings reject worker and external reporting requests before parsing the body. They also disable Library Review. This cannot stop work that has already started, another server or a direct database writer.

## Browser contract

Use same-origin requests. Reject redirects. Send JSON POSTs with the exact browser Origin and no query string. Keep the question local until explicit preview. Do not send project, user or mode selectors.

- `GET /api/build` without parameters returns `OwnerLookup`. Validate `mode: "lookup-only"` responses with `ownerLookup` in `lib/build/owner-lookup-api.ts`. Render only the trial view for this response. An empty list means no confirmed records. Show no create, file, Send, Start or keyboard send action.
- `POST /api/build/product-link` accepts `{"alias":"Add source","app":"estio"}` or `{"hash":"#!subject/library-import","app":"estio"}`. Edition is optional. Only follow a `subject` result that matches a listed ID. Respect `choose-app`, `review` and `unknown`. Raw fragments and job links are invalid.
- `POST /api/build/product-memory` accepts the three existing contracts below. The responses retain the normal schemas. Use a concrete edition for overview and preview. Direct history also supports the shared `both` scope. Follow each citation to its own scope, record and revision. Use the optional `afterPosition` for subsequent history pages.

The following examples use a synthetic shared feature.

```json
{"mode":"lookup-only","products":[{"id":"library-import","revision":2,"name":"Import video","kind":"feature","app":"both","primaryArea":"Studio"}]}
```

| Request | Response schema |
| --- | --- |
| `{"action":"read","target":{"subjectId":"library-import","kind":"feature","nodeRevision":2,"app":"estio"}}` | `ownerMemoryPage` |
| `{"action":"overview","target":{"id":"library-import","revision":2,"app":"estio"}}` | `ownerOverview` |
| `{"action":"preview","app":"estio","question":"Improve how we add videos.","selection":{"id":"library-import","revision":2,"app":"estio"}}` | `ownerBriefingPreview` |

Omit `selection` for advisory search. A suggestion grants no execution authority. The overview can include scoped open work. Preview returns bounded guidance with paired citations and work references. It sends no message and starts no work. Keep the draft unchanged. Discard results after changes to the draft, edition or selection. Reload on 409. Clear private data and cancel pending reads on 401 or 403. Reject malformed or unexpected responses.

## Limits and rollback

The [restored browser check](owner-lookup-journey.md) passed with synthetic sign-in. Complete the [audit checklist](owner-trial-audit.md) before activation. Verify both slots, routing, actual Clerk claims, permissions, stopped writers, administrator inventory and compatible recovery on restored data. Existing records must include confirmed identity, an approved alias and edition decisions. This mode cannot prepare them.

To end a trial, restrict interactive access first. Check that the independent writing switches are off. Remove the trial setting consistently across serving processes only when the normal administrator audience, operator commands and automatic archive can resume. Drain stale processes and reload clients. Confirm normal responses and disabled identity and memory operations. Keep workers stopped pending separate approval. Preserve identity and journal data. An older binary can reject confirmed records even when all switches are off.

## Local evidence

The [handler test](../../lib/build/owner-lookup.db.test.ts) uses simulated Clerk and request context with disposable PostgreSQL. It creates a renamed shared feature and two decisions through the normal API. Lookup works with both writing switches absent. It reopens the same ID by alias and typed fragment. Both editions return the correct accepted revision and its original feedback citation.

The test compares nodes, edges, memory events, control, jobs, conversations, filing and Review tickets before and after the trial. A completed plan remains open until the normal GET archives it. Separate cases exercise empty data, conflicting settings, invalid settings, a changed request, changed membership, demotion and normal mode recovery. [Bearer checks](../../lib/build/access.test.ts) verify that worker and reporting credentials remain separate.

The run followed the [scratch recipe](../2026-12-19-dearbuild/combined-checks.md) under `scripts/local-heavy-work.py` at reduced priority. The task checkout had no dependency link. The temporary archive included the local source changes. It copied Prisma packages privately from canonical dependencies and generated both clients inside the guarded directory. The checks used no live database, browser, worker service, real T3 or provider. They exclude a full build, migration rehearsal and live release verification.

Final focused run on 20 December 2026 passed 183 tests, including parent tests, with zero failures and zero skips. Strict TypeScript passed for the lookup files, Build routes, access, operator recheck, link API and memory API tests and their imports. The test selection inside scratch was:

```zsh
node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{owner-lookup.db,access,operator-recheck.db,product-links-api.db,product-memory-api.db,product-identity-api.db,review-note-association.db,review-launch-http.db,workspace-scope.db,subject-briefing.db,briefing-search.db,briefing-work.db,agent-briefing.db,product-links.db,review-guidance-service.db,talk-identity.db,workspace-view}.test.ts
```

## Combined verification

On 20 December, the local integration at `f932207d` passed 228 tests with zero skips. Focused strict TypeScript also passed. The [isolated setup](../2026-12-19-dearbuild/combined-checks.md) used private clients, disposable PostgreSQL and simulated sign-in.

The run repeated the handler selection above and added Product grouping, routing status, routing preview and guidance HTTP tests. Three offline Chrome journeys covered the existing Library owner, filing and guidance flows in normal mode. Trial checks used the actual server handlers. The [interface checks](owner-lookup-ui.md) used simulated responses. The [two-slot API checks](owner-lookup-runtime.md) used synthetic sign-in.

With conflicting settings, trial requests could read the selected decisions but could not submit commands or file notes. A completed conversation remained unarchived until normal mode resumed. A changed owner binding stopped an in-flight lookup. These checks do not cover independent workers or live sign-in.
