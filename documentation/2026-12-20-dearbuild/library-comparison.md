# From a Library comment to the right feature

**20 December 2026 · Local candidate `7fdcfda5`**. The four changes below passed together. The tests use simulated sign-in and release evidence. Production Review and owner memory remain disabled.

## What the owner can try in the fixtures

1. Open Studio Library from DearBuild in a second tab. Select the import button, the page or a region. Enter a comment and an optional goal. The [Library receiver](../2026-12-19-dearbuild/review-page-picker.md) opens the editor only after the document and session checks pass.
2. Keep the draft during a slow Location check. After a lost reply, choose **Try again** to repeat the original submission. A changed publication stops the save. The [earlier database journey](../2026-12-19-dearbuild/phase-3.md#permanent-acceptance-journey) verified one stored note after a retry.
3. Open **Saved comments** in DearBuild. Choose **Compare features** to see how each feature relates to the original target and goal. The [comparison](../2026-12-19-dearbuild/review-note-features-view.md) leaves every option unselected.
4. Choose **View Product overview** for one feature. The view checks its permanent ID, Estio scope and current revision. A stale choice requires a new comparison. Returning restores focus and preserves unsent drafts.

The original comparison fixture used simulated responses. The [subsequent browser test](compare-owner-journey.md) opens a persisted comment through actual middleware and handlers. It verifies both purposes, the exact Estio overview, stale revision refusal and access loss. The [owner service check](association-checks.md#owner-service-and-routing) covers filing separately.

## What the system can infer

The [work reader](../2026-12-19-dearbuild/routing-work-evidence.md) checks related discussions and open jobs in one database snapshot. It uses a test selection. A missing result cannot establish that no work exists. Before a routing suggestion, read the latest [owner correction](association-checks.md) and check that it still applies. Never restore an earlier choice after removal. Keep uncertain delivery on hold until the previous attempt is reconciled.

The [impact preview](../2026-12-19-dearbuild/release-impact-preview.md) traces changes through the earlier and later import graphs separately. A removed import can affect a page even when the imported file stays unchanged. Each publication needs its own Product links. Current links cannot reconstruct past associations. A source change does not establish a change in behavior or revise approved guidance.

## Integration evidence

| Step | Task commit | Local commit |
| --- | --- | --- |
| 3.5b3 · Compare features | `8e099471` | `0edf1c34` |
| 3.2d · Connect the picker | `56d8e171` | `4d380372` |
| 4.1a2 · Read related work | `64ce81d8` | `df11f38c` |
| 4.5a · Trace a release change | `399d5a0c` | `7fdcfda5` |

**189 tests passed with zero skips.** Focused strict TypeScript and Git whitespace checks passed. The local merge check against `release/studio-go-live` at `6c601eb0` found no textual conflict. The release branch did not change.

Use the [isolated setup](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export. Generate both clients in the private source archive. Block external fetches. Run Chrome with GPU acceleration disabled in the temporary copy. Run the following suites from that archive.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  lib/build/{review-note-association-storage.db,review-note-features-api.db,review-note-features-api,review-history-api.db,routing-work-evidence.db,routing-preview,subject-discussions.db,briefing-work.db,release-impact-preview,product-identity,release-evidence,review-page-entry.db}.test.ts \
  tests/dearbuild-picker/review-page-entry.browser.test.ts \
  'app/(main)/dearbuild/'{review-note-features-view,saved-comments,product-overview}.browser.test.ts
```

All four clean task checkouts remain registered and unpublished for integration. They had no application build output. No live sign-in, shared database, agent delivery, full application build, push or deployment occurred.

## Before live use

The [production document source](../../app/(main)/_review/library-evidence.ts) is absent. The [request path](../2026-12-19-dearbuild/review-ingress.md) lacks verified original navigation evidence. Prove private delivery to the intended tab, the rendering release and current serving release. Verify both web ports, ordinary visits, denied requests and real sign-in. Keep saves closed until the server can check each observation independently.
