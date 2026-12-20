# DearBuild 2.2 — Resolve an approved product subject

This is an offline part of [task 2.2](../dearbuild-implementation-plan.md). The [resolver](../../lib/build/product-identity.ts) reads an authorized projection. It performs no lookup, write, approval or model call.

## Studio Library → Add source

Suppose the owner confirms **Add source** on the Library page. Its saved feature ID is `feature-a1` in the fixture. The owner renames it **Import video** and confirms **Add source** and **Add videos** as aliases. The ID stays the same. A lookup for **Add videos** in Studio can now find that ID. A CRM feature also called **Add source** makes an unqualified lookup ambiguous.

The returned ID can later locate a decision about duplicate URLs and human notes. The fixture supplies a synthetic check. It proves neither the behavior of Library nor retrieval of an earlier decision. There is no live knowledge or conversation integration here.

## Reader contract

- Authenticate first. Use [the server project context](project-access.md) and `projectIdOf(project)`. Select a concrete edition. Never accept scope from the search text or a client project selector.
- Restrict nodes, edges and both endpoints by project before joining. Resolve edition applicability before projecting aliases, keys and links. Include a shared record only when it applies to both editions. A scanner default of `both` alone does not establish that. Exclude unknown scope.
- Supply one row per approved subject. Use the existing confirmed feature node ID verbatim. Give a confirmed process an explicit, permanent ID. Keep its file IDs and `process:<slug>` separate. Never derive identity from a route, label, job story or import.
- Supply the approved primary area separately from the edition. For example, Studio is an area in both Estio and Substo. Confirm aliases and key history with the owner. Never copy a previous name into that history automatically.
- Use `id` for a known subject, `key` for an existing Product link and `name` for a phrase. IDs and keys compare exactly. Names ignore case and repeated whitespace but retain punctuation. A route is an optional consistency check. It cannot settle an ambiguous move.

The resolver checks project and edition again before considering candidates or links. A match needs one consistent subject and an ID, confirmed key or confirmed alias. A label, display key or route alone can only suggest review. Duplicate IDs, conflicts and ties also require review. Unknown results disclose no other candidates. Neither outcome authorizes creation. A later reader must handle missing access or unavailable evidence separately.

## Next projection and persistence step

1. Reuse the project-scoped BuildNode. Keep its ID through owner edits. The current draft confirmation in `store.ts` hashes a page ID and name. Resolve an existing subject before creating a new record. Require explicit review for uncertain matches. Use the existing expected revision check for changes.
2. Extend the strict node contract deliberately for approved process identity, primary area, aliases and prior keys. The current contract has no process kind or alias history. Keep one owner record per subject. Leave scanner resources and curated BuildEdge records on their original IDs. Test persistence and replay on disposable data before enabling this path.
3. Join page → subject `contains`, subject → operation resource `uses`/`reads`/`writes`, and subject → rule `governed-by`. Provide the related node, edge kind and evidence from that join. A verified link requires the correct relation, confirmed edge at the related source revision, verified freshness, matching evidence revision and checks. Only a verified page containment describes current page ownership. Other relations describe dependencies or rules. No link proves deployment.
4. Keep [retired pages](retired-pages.md) historical. Reuse the scanner removal marker. Keep stale or inferred links as evidence. Never transfer containment through a route match or `previousPages`. Confirm a new link separately and preserve the original.
5. Keep `productMap.byId`, `byJob` and existing `/dearbuild#<record>` navigation working. Pass current display keys and reviewed prior keys to the resolver before collapsing colliding labels. Preserve job fragments as job links. Later, pass the resolved ID into Talk instead of relying on the text of `About "Name" (feature)`. Recheck scope and revision at write time.

## Local checks

Run `node --import tsx --test --test-concurrency=1 lib/build/product-identity.test.ts`. The [fixtures](../../lib/build/product-identity.test.ts) exercise renames, process history, conflicting names and keys, project and edition collisions, page evidence and repeatable ordering. They use no database or provider.

All nine tests passed on the task checkout based on `6a471287`. Focused strict TypeScript passed for both new modules and their imports. The staged diff passed the whitespace check. No full build, live acceptance or deployment ran for this task.
