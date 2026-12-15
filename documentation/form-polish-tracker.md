# Form polish tracker

Branch `polish/form-pages`. One commit per page group. Deploy after every second task through `release/studio-go-live` (see [release workflow](release-workflow.md)). The design system is [Form](design-system.md). The UI rules are in [UI design principles](ui-design-principles.md).

Status: `todo`, `done (SHA)` or `skipped (reason)`.

Out of scope for every group: Knowledge pages (`studio/(tenant)/knowledge/**`), tenant public websites (`(public-site)`, `(substo-site)`, `widget/*`), SSO and OAuth plumbing routes, backend rewrites beyond what a page needs.

## Groups

| # | Group | Pages (under `app/(main)`) | Status |
| --- | --- | --- | --- |
| 1 | App shell | Sidebars, top bar and navigation for both brands (`components/app-shell/`, `admin/_components/admin-navigation.tsx`), `select-location`, `dashboard`, `studio/select`, the `(main)` root (`page.tsx`) | done (b3d2828c) |
| 2 | Studio Library | `studio/(tenant)/library`, `library/[recordId]`, `library/[recordId]/template` | done (9b841824) |
| 3 | Studio Content | `studio/(tenant)/content/**` (create, idea-reviews, script-briefs, templates, `[recordId]`, shoot) | done (see Task 3 log) |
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
| 2026-12-15 | Library: the page head uses `fm-title--compact` (28 px), not the 34–48 px `fm-title`. Cards are soft fills with no border; Archive and Delete stay visible. The add dialog and the delete dialog use `FormDialog` (new `wide` and `onCloseAutoFocus` props). Delete forever is the new `danger` button variant. Tabs (`SourceTabs`, section jump links) use `fm-tab`, which now also reads `aria-selected`. | Principles: content first, compact creation, destructive confirm names its consequence. Owner decisions kept: one-row search and filters with a phone sheet, Move to Bin or Delete forever with the cascade preview, adaptive auto-refresh (untouched). |
| 2026-12-15 | `library/[recordId]/template` stays a redirect to `#script`. No UI to polish. | Script-template extraction runs from the source assistant. |
| 2026-12-15 | `NotificationItem` renders a button when it has no `href`. | The bell opens items in place. A link without `href` is not keyboard reachable. |

| 2026-12-15 | Added shared parts: `FormPage` (page column; `frame={false}` for pages with `position: fixed` parts, because `fm-frame` is a containing block), `Crumbs`, `Field`. New CSS: `fm-label`, `fm-check`, `fm-board`/`fm-column`/`fm-item`, `fm-prose`, `fm-quote`, `fm-progress`, `fm-details`, `textarea.fm-field`. | These patterns repeat on every form and review page. |
| 2026-12-15 | Review and brief pages show plain status ("Waiting to start", "Working on it", "Failed"), never the raw job status. They refresh by themselves while a run is queued or running. | Raw statuses were unclear, and the user had to press Refresh. |
| 2026-12-15 | `BinDeleteButton` default trigger is a Form ghost button; the content board says "Move to Bin" (what it does). The confirm button is the `danger` variant. | The old red link said "Delete" but only moved the piece to the Bin. |

## Follow-ups for later groups

- Group 8: `/setup` (GoHighLevel install copy) and `/marketing` still carry old marketing copy and styles. `components/wrapper/footer.tsx` still uses shadcn parts.
- Group 6, 7: pages that pass `className` to `QuickAssistStartButton` (`contact-viewing-manager.tsx`) may need a Form variant.
- Every group: pages now sit inside the Form bridge. Replace one-off colours (`bg-blue-50`, `text-slate-*`, gradients) with `form-*` names as each page is polished.

## Known test state

- `app/(main)/studio/_components/library-cards.test.tsx` fails at HEAD before this work (`server-only` is imported through `knowledge-erasure-control`). Not caused by Form changes.

## Task log

### Task 1: App shell (2026-12-15)

Commit: b3d2828c. Not deployed (deploy follows Task 2).

### Task 2: Studio Library (2026-12-15)

Commit: 9b841824. Deploy: see the report in the thread. The detail page panels (transcript, slides, summary, comments, Knowledge line) mostly use shadcn semantic classes, which now resolve to Form through the shell's bridge. Raw colours (amber, emerald, red) were replaced with `form-*` names, section cards became soft fills, and tabs became Form pills.

### Task 3: Studio Content (2026-12-15)

Commit: see `git log` (subject "Polish Studio Content to Form"). Not deployed (deploy follows Task 4).

Pages: content home (board with search, stage and archived filters; distinct empty and filtered-empty states), create, `[recordId]` (workspace header, tabs, record form, next steps, linked records), shoot, `[recordId]/script-briefs`, idea reviews (list and result), script briefs (list and result, apply form), templates (list, new and detail, from-video review). Shared parts restyled: `ContentRecordForm`, `StudioTextProviderChoice`, `InternetResearchToggle`, `ScriptTemplateBeats`, `WebResearchSources`, `TextRunProvenance`, `StudioAttachments`, `MacChip`, `AssetsRail`, Make video trigger, Create with Studio panel and draft panel.

Fixed: shoot page kept a disabled Make video with no reason; review pages needed manual refresh; template extraction page used a raw `<a>` refresh and a redirecting link; duplicate "Recent script briefs" and "Script briefs" labels; the content home had six unstyled text links; empty states for ideas, reviews, briefs and templates; template-beat limit now says why Add beat is disabled; copy no longer assumes real estate ("Location" kept where it names the product concept).

Not changed: inner editors and panels (script block editor, storyboard, timeline, player, agent chat, shot recorder, make-video dialog body, voice picker). They are shared with the Library assistant and only follow the Form bridge. The review pages still format times in `Asia/Nicosia`.
