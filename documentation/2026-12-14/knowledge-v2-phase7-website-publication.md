# Phase 7.2 and 7.3 Website publication

## Acceptance interfaces

- Open **Website publication** in the subject actions. Use an account with current Website and Knowledge administrator access in that Location.
- Select up to ten accepted statements from one subject. Enter a public title and a page slug. Select **Preview public page**.
- Compare the current and proposed text. Use **Open exact evidence** to open each private citation at its saved revision. Check the text and evidence, then select **Approve and publish**.
- Open the Estio canonical tenant domain at `/<page-slug>` or the Substo host at `/sites/<site-slug>/<page-slug>` anonymously. Check the HTML, metadata, site map and Flight payload for excluded facts, private titles, quotes and IDs.
- Revise one selected statement. Check **Public version out of date** and compare the anonymous response with its earlier approved content. Approve an update, then use **Withdraw page** and reload the anonymous URL.

The signed-in path is `/studio/knowledge/subjects/<subject-id>/publication`. It uses the active Location and app. The preview expires after 15 minutes. A new preview replaces the previous one for that subject. Withdrawal keeps the page slug reserved. A change to the website address hides the old snapshot. Approval at the new address uses the same page slug.

The Website renderer receives approved text only. `ContentPage` holds an empty, unpublished reservation under its existing Location and slug constraint. The migration stores approved text and private evidence links in separate tables. Rolling back the app removes the snapshot reader while the reservation stays unpublished. Privacy erasure removes affected snapshots and clears pending previews. The restore ledger applies the same deletion before the Studio readiness gate opens.

## Verification

| Check | Result |
| --- | --- |
| [PG17 and pgvector assertions](../../studio/tests/knowledge-phase7-website-assertions.sql) | Passed in the disposable Phase 5 restore with the Phase 6 and 7 migrations. Covered two Locations, both editions, a selected subset, member and cross-app denial, revoked and reconnected access, local-only and private evidence, address changes, draft collisions, exact previews, consumed and stale approvals, stable public output, explicit updates, withdrawal, erasure and restore replay. |
| Two concurrent PostgreSQL sessions | Passed both write orders. Approval and an ordinary draft rename competed for the same slug. The losing write waited and then failed the unique constraint. The winning page and ordinary draft stayed intact. |
| [Website route and rendering tests](../../lib/website/knowledge-publication.test.tsx) | 23 tests passed with the existing Website controls. Both route adapters rendered the approved text and metadata with synthetic markers. A React Flight test confirmed the shared renderer leaves private configuration and evidence out of the payload. |
| Chromium at 1280 × 800 and 390 × 720 | Passed populated and empty views, stale-approval feedback, preview heading focus and withdrawal dialog keyboard checks. Checked focus containment, Escape, focus return and horizontal overflow. [Desktop](phase7-website-publication/desktop-review.png) · [Mobile](phase7-website-publication/mobile-review.png) |
| Changed modules and patch | TypeScript passed for 17 files. `bash -n scripts/test-studio-ai-routing.sh` and `git diff --check 9812e357` passed. |

The browser check rendered the actual publication form and Knowledge styles with a synthetic action transport. SQL covered persistence and authority. The route tests used synthetic site resolution and the real shared renderer. Signed-in acceptance, anonymous host checks and the full build remain part of the owner's release integration. This run used disposable data and made no live site changes or provider calls.
