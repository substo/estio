# Form polish tracker

Branch `polish/form-pages`. One commit per page group. Deploy after every second task through `release/studio-go-live` (see [release workflow](release-workflow.md)). The design system is [Form](design-system.md). The UI rules are in [UI design principles](ui-design-principles.md).

Status: `todo`, `done (SHA)` or `skipped (reason)`.

Out of scope for every group: Knowledge pages (`studio/(tenant)/knowledge/**`), tenant public websites (`(public-site)`, `(substo-site)`, `widget/*`), SSO and OAuth plumbing routes, backend rewrites beyond what a page needs.

## Groups

| # | Group | Pages (under `app/(main)`) | Status |
| --- | --- | --- | --- |
| 1 | App shell | Sidebars, top bar and navigation for both brands (`components/app-shell/`, `admin/_components/admin-navigation.tsx`), `select-location`, `dashboard`, `studio/select`, the `(main)` root (`page.tsx`) | done (5893dd9f) |
| 2 | Studio Library | `studio/(tenant)/library`, `library/[recordId]`, `library/[recordId]/template` | todo |
| 3 | Studio Content | `studio/(tenant)/content/**` (create, idea-reviews, script-briefs, templates, `[recordId]`, shoot) | todo |
| 4 | Studio other | Studio home (`studio/(tenant)/page.tsx`), `youtube`, `schedules/**`, `jobs/**`, `bin`, `brand-profile`, `onboarding`, `related-history`, `records/**`, `studio/invite/[token]` | todo |
| 5 | CRM Contacts and Companies | `admin/contacts/**` (list, view, edit, modal routes), `admin/companies/**` | todo |
| 6 | Conversations, Live Assist, Viewings | `admin/conversations` (+ `import`), `admin/live-assist` (+ `sessions/[id]`), `admin/viewings/sessions` (+ `[id]`) | todo |
| 7 | Properties and Prospecting | `admin/properties` (list, `[id]`, `[id]/view`, `import`, `feed-inbox`), `admin/prospecting`, `print-preview` | todo |
| 8 | Admin content, website and misc | `admin/content/**` (home, pages, posts, favorites, search, submissions, website, appearance, navigation), `marketing`, `admin/projects`, `admin/analytics`, `admin/page.tsx` (admin home), `admin/onboarding`, `setup`, `sim-relay` | todo |
| 9 | Settings general | `settings` (overview), general, team, notifications, contacts, conversations, location-data, media, property-media, voices, live-assist, `prospecting/**` | todo |
| 10 | Settings AI, integrations, computer | `settings/ai/**`, `settings/integrations/**`, `settings/computer`, `account/connections` | todo |
| 11 | Platform, auth, legal | `admin/platform` and `admin/platform/build/**`, `(auth)/sign-in`, `(auth)/sign-up`, `(auth)/user-profile`, `admin/user-profile`, `privacy-policy`, `terms-of-service`, `support-access-invalid`, `whatsapp-bridge` | todo |

Not in any group (skipped): `studio/(tenant)/knowledge/**` (Knowledge v2 thread), `widget/*` (tenant themes), `sso/*` and `oauth/authorize` (plumbing), `admin/contacts/@modal` slots are part of group 5.

## Decision log

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-15 | The app shell wraps everything it renders in one `FormScope` (not `frame`, which would make a containing block for fixed elements). Pages inside the shell therefore take the Form shadcn bridge (colours, 19 px `--radius`, system font) before their own group is polished. | The shell sets the pattern for every page. One scope means one theme. A page is polished later by replacing one-off styles, not by adding its own scope. |
| 2026-12-15 | Added `.form-bridge` (the bridge variables only) and `useFormBridgeClass()`. Portaled shadcn parts (dropdown, popover, select, tooltip, sheet, dialog, alert dialog, hover card) add it, so they match the scope they opened from. Outside a `FormScope` the hook returns nothing and the part is unchanged. | Radix portals to `<body>`, outside `.form-scope`. `useFormScopeClass` always returns `form-scope`, which also sets a canvas background and would break popovers. |
| 2026-12-15 | The sidebar is a soft fill with no border. The current page is a canvas-coloured raised pill. Nav rows reuse `fm-rail-item`. The product switch reuses `fm-segmented` with an `aria-current="page"` state. Expanded width is 208 px (was 160 px). | Form separates parts with fills, not borders. 160 px was too narrow for Form's 14 px labels. |
| 2026-12-15 | Substo "Setup pending" modules show a second line under the label, not a right-hand tag. | The tag hid the label at sidebar width. Docs rule 7 still holds: unfinished modules are visible and inert. |
| 2026-12-15 | Removed the dead shortcut hints (⇧⌘P, ⇧⌘Q) from the profile menu. The avatar is now a real button. | No key handler existed. The old trigger was a `span` and could not be reached by keyboard. |
| 2026-12-15 | Removed the duplicate Theme row from the phone menu. | The header already shows the theme switch at every width. A control shows its state once. |
| 2026-12-15 | `QuickAssistStartButton` uses `FormButton`. Class overrides on `fm-*` parts can lose to the later-loaded `form.css`; prefer new variants over `className` overrides. | Same button everywhere. `form.css` loads after Tailwind utilities. |
| 2026-12-15 | The `/` landing page and the public marketing header (`components/wrapper/navbar.tsx`) are rewritten in Form with truthful copy. All GoHighLevel claims removed (rule 8). Dead links to `/admin/leads/inbox` removed. `/setup` is no longer linked from the landing page. | The `(main)` root is in Group 1. `/setup` is a GHL install page and belongs to Group 8, which must decide whether to keep or delete it. |
| 2026-12-15 | `NotificationItem` renders a button when it has no `href`. | The bell opens items in place. A link without `href` is not keyboard reachable. |

## Follow-ups for later groups

- Group 8: `/setup` (GoHighLevel install copy) and `/marketing` still carry old marketing copy and styles. `components/wrapper/footer.tsx` still uses shadcn parts.
- Group 6, 7: pages that pass `className` to `QuickAssistStartButton` (`contact-viewing-manager.tsx`) may need a Form variant.
- Every group: pages now sit inside the Form bridge. Replace one-off colours (`bg-blue-50`, `text-slate-*`, gradients) with `form-*` names as each page is polished.

## Task log

### Task 1: App shell (2026-12-15)

Commit: 5893dd9f. Not deployed (deploy follows Task 2).
