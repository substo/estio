# Studio 01 — Library and Content navigation

17 December 2026. Local candidate based on `2e082c33`. Estio and Substo use these routes.

## Checked paths

| Entry | Destination or behavior |
| --- | --- |
| Library → Knowledge → Resume script | Opens the linked Content record with `?mode=script&brief=open`. A saved brief counts as work. An empty attempt cannot displace saved work or the account’s completed conversation. |
| Library → Script | Shows each linked title, update time, status and a short preview of the saved brief. Archived records open for review. Each link carries its own record ID. |
| Content pipeline | **Open brief and script** bypasses a remembered workspace mode. The title still opens the usual workspace. |
| Use idea, Use as brief and Create linked idea | The first two already navigate to the saved record. The linked idea action now opens the same editor with the brief expanded. |
| Editor → Back to source | A normal document link preserves the editor’s unsaved-change warning. The source opens on Script and marks the returning record **Just viewed**. Multiple references without a single original have a source picker. |
| Earlier chat answer | **Review answers in Ask AI** opens the current draft’s panel when an eligible answer exists and the saved brief is empty. The author still selects **Use as brief**. Opening the panel saves nothing. |
| Old Library `mode=create&draft` or Content `create?draft` links | Resolve the saved record. A missing source link cannot silently start a replacement conversation. A focused proposal keeps its turn and index. Source citations, transcript searches and slides take precedence over a stale creation URL. |
| First Brainstorm turn | The source listens for `studio:source-draft-created` from its own source ID. It requests a fresh server read. The Brainstorm owner supplies the event. |

The Location and record checks run before sorting. A preferred UUID changes the order of eligible links only. The 100-link limit stays in place. The Script list uses shared record metadata. Private chat answers stay under the existing account and app checks. A late save cannot change a different Assistant session. No schema or provider changes are required for this slice.

## Offline verification

The following command passed 34 tests with zero failures or skips.

```sh
node_modules/.bin/tsx --experimental-test-module-mocks --test --test-concurrency=1 \
  studio/tests/{script-navigation-browser,script-navigation.db,brief-editor-browser}.test.ts \
  lib/studio/{script-navigation,citation-navigation,script-brief-edit-policy,brainstorm-round,format-time,content-policy}.test.ts \
  'app/(main)/studio/_components/agent-chat.test.tsx'
```

- `studio/tests/script-navigation-browser.test.ts` ran Chrome at 1280 × 800 and 320 × 800. It exercised the populated and empty lists, identical titles, keyboard selection, earlier answer, Escape, focus return and the return link. It checked overflow, scoped refresh, the current draft and late responses. No POST occurred.
- `studio/tests/script-navigation.db.test.ts` used 109 synthetic records in an isolated PostgreSQL cluster on a temporary Unix socket. The real relation and Resume queries kept the oldest requested link in 100 rows. Malformed, unrelated, deleted, hidden setup and foreign Location preferences did not change the result. Another account’s completed answer could not promote its draft. The test removed the cluster.
- `lib/studio/script-navigation.test.ts` covered explicit drafts, proposal focus, evidence precedence, stale links and source return identity. The existing editor fixture covered autosave and conflicts at 1280, 360 and 320 pixels.
- `git diff --check` passed. Node reported loader and mock API deprecation warnings.

## Limits

The fixtures used local responses and a synthetic database schema. They did not exercise a signed-in Next.js session, real provider responses, the production database or deployment. The navigation fixture dispatched the Brainstorm event directly. Verify delivery after integration. The Assistant still loads the latest 40 turns and can fetch an older focused proposal. The existing general record list cap remains 100 links. No full build or typecheck ran in this checkout.
