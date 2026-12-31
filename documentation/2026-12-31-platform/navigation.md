# Estio Platform navigation

## Decision

Use `/platform` as a first-party Estio area alongside `/settings` and `/dearbuild`. A platform administrator can open it without choosing a Location. The CRM dashboard links there. The Substo administrator shortcut opens Estio separately and carries no identity or Location. Back to app reads the tab's last product and falls back to `/admin`. The app checks its own access on return.

| Menu | Page | Current address | Previous address |
| --- | --- | --- | --- |
| Platform | Overview | /platform | /admin/platform |
| Access | Access requests | /platform/access | /admin/platform/access |
| Access | Access settings | /platform/access/settings | /admin/platform/access/settings |
| Access | Email & notifications | /platform/notifications | /admin/platform/notifications |
| Operations | System Health | /platform/health | /admin/platform/health |
| Operations | Backups & recovery | /platform/backups | /admin/platform/backups |
| Development | DearBuild | /dearbuild | /dearbuild |

Use one ordered list of links on desktop and in the mobile Sheet. Mark the exact current page. Access settings has the parent trail Platform → Access requests → Access settings. Only an explicit edition crosses related links. The directory uses `edition`, requests use `realm`, and settings and email use `app`. Searches, selected Locations and action results remain local. The pending shortcut opens pending requests across both editions.

DearBuild keeps its own workspace. The owner view has Home, Product, Chats, Work, Playbook, Settings and an edition selector. A Platform link leaves the workspace. It does not change views, start work or grant access. Workspace and Design retain their own navigation in normal mode. Existing product, task and Library fragments keep their meaning. The old Build and Build Design handlers continue to point directly to `/dearbuild` and `/dearbuild/design`.

## Research and review

The signed-in overview showed the CRM sidebar, Studio switch and five shortcut buttons. The live Access settings trail started in shared Settings and omitted its current page. The owner workspace lacked the Platform link present in normal mode. The former parent CRM layout enforced Location and onboarding. A single Location or a master fallback can hide that dependency.

Shipped Settings (17295e16d, included in 5255d6874) and its Estio decision under Account and Location access establish direct links, one current item, parent links and a tab-local return preference. The implementation uses the existing Form components and Radix Sheet. See [consistent order](https://www.w3.org/WAI/WCAG22/Understanding/consistent-navigation.html), [breadcrumbs](https://www.w3.org/WAI/ARIA/apg/patterns/breadcrumb/) and [dialog keyboard behavior](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).

Hiding the CRM menu would leave Location redirects and app providers in place. A [route group](https://nextjs.org/docs/app/api-reference/file-conventions/route-groups) would remove these dependencies while preserving the address. The independent Astra High review favored that option to avoid migration. After the owner prioritized the long-term experience, the shorter sibling address won. It accurately represents the independent area. The former public path returned 404 before the change. Website routing and redirect rules now reserve the root. New links go straight to their destinations. The authenticated compatibility handler preserves old email, notification and bookmark queries. Browsers retain fragments.

The review also identified two access gaps. Tenant hosts share the Estio identity realm. The old overview could start reads before its layout returned. The server now checks the application host, signed-in identity, matching realm, platform role and absence of an actor before overview reads. Middleware rejects other hosts before website lookup. Each action retains its own checks. Starting impersonation requires an Estio application host. Session cleanup remains available. Health retains the separate owner check. DearBuild retains its project, mode and owner gates.

The scanner derives file IDs from source paths. Current planning, architecture and release classification follow the new files. Historical entries retain their original evidence. No approval or review grant transfers with a move.

## Verification paths

- Use `app/(main)/platform/navigation.browser.test.ts` for responsive ordering, current state, focus, history, edition links and storage fallback.
- Use `app/(main)/admin/platform-entry.test.ts` for the dashboard handoff, direct authority, directory filters, empty results and membership lookup.
- Use `lib/auth/host-routing-policy.test.ts`, `lib/auth/estio-public-site-policy.test.ts` and `lib/build/access.test.ts` for sign-in, website separation, direct denial and old links.
- Use `scripts/test-access-beta.sh` for isolated PostgreSQL access decisions and rendered views. Use the existing DearBuild and app shell browser tests for drafts, saved links, revocation and shared Settings.
- Check the serving revision separately in Work → Recent changes. A task report alone cannot confirm publication.

## Local results

The final runs passed 354 distinct named tests, including browser runs with synthetic data. The main group passed 222 checks. The remaining suites covered access delivery in isolated PostgreSQL, task approval through simulated publication and rollback, the owner dashboard, access revocation, the CRM and Studio shell, Settings, historical links and planning. Repeated tests count once. The mobile menu tests used 320, 390, 768 and 1440 CSS pixels. No real backup, access decision, impersonation or task was initiated.

The full local TypeScript check exhausted its default heap. The larger retry stopped under memory pressure. A native TypeScript check of changed sources and their dependencies found a navigation type error and unrelated errors in unchanged AI, conversations, CRM and WhatsApp dependencies. After the menu fix, the repository compiler passed the focused navigation, page mapping and browser test check. The full repository typecheck remains unverified.
