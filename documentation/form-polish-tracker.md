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
| 4 | Studio other | Studio home (`studio/(tenant)/page.tsx`), `youtube`, `schedules/**`, `jobs/**`, `bin`, `brand-profile`, `onboarding`, `related-history`, `records/**`, `studio/invite/[token]` | done (f5b80c73) |
| 5 | CRM Contacts and Companies | `admin/contacts/**` (list, view, edit, modal routes), `admin/companies/**` | done (see Task 5 log) |
| 6 | Conversations, Live Assist, Viewings | `admin/conversations` (+ `import`), `admin/live-assist` (+ `sessions/[id]`), `admin/viewings/sessions` (+ `[id]`) | done (see Task 6 log) |
| 7 | Properties and Prospecting | `admin/properties` (list, `[id]`, `[id]/view`, `import`, `feed-inbox`), `admin/prospecting`, `print-preview` | done (see Task 7 log) |
| 8 | Admin content, website and misc | `admin/content/**` (home, pages, posts, favorites, search, submissions, website, appearance, navigation), `marketing`, `admin/projects`, `admin/analytics`, `admin/page.tsx` (admin home), `admin/onboarding`, `setup`, `sim-relay` | done (see Task 8 log) |
| 9 | Settings general | `settings` (overview), general, team, notifications, contacts, conversations, location-data, media, property-media, voices, live-assist, `prospecting/**` | done (see Task 9 log) |
| 10 | Settings AI, integrations, computer | `settings/ai/**`, `settings/integrations/**`, `settings/computer`, `account/connections` | done (see Task 10 log) |
| 11 | Platform, auth, legal | `admin/platform` and `admin/platform/build/**`, `(auth)/sign-in`, `(auth)/sign-up`, `(auth)/user-profile`, `admin/user-profile`, `privacy-policy`, `terms-of-service`, `support-access-invalid`, `whatsapp-bridge`, `oauth/authorize` (consent UI), `print-preview` (toolbar) | done (see Task 11 log) |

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

| 2026-12-16 | Times on Studio pages use `StudioTime` (`app/(main)/studio/_components/studio-time.tsx`) and `lib/studio/format-time.ts`. It formats in the Location's `timeZone` (now on `StudioAccess.timeZone`, optional). Without a saved zone it shows UTC first and then switches to the browser's zone. The `Asia/Nicosia` formatting is gone from the review, jobs and reconciliation pages. | A Location can save an IANA zone (`Location.timeZone`). The old pages showed one fixed zone to everyone. |
| 2026-12-16 | Studio schedules run their daily time in the Location's time zone. New schedules save with it; the form says "Times are in <zone>." Existing rows are not changed: a schedule keeps its stored zone (database default `Asia/Nicosia`) until it is saved again, then it moves to the Location zone. The form says so for such a schedule. | Migration `20261219283000_studio_schedule_location_time_zone` adds a `p_time_zone` overload of `studio_save_schedule` (the old nine-argument one stays for blue/green), validates names against `pg_timezone_names`, lets `studio_next_schedule_due` use the row's `time_zone`, and replaces the check that pinned every row to `Asia/Nicosia`. The legacy importer still accepts only `Asia/Nicosia`. |
| 2026-12-16 | Jobs hides idle telemetry: the server-worker line shows only when the worker is offline, and a collapsed "Server worker" block holds the check button. Attempt counts, usage and token details sit behind each job's "Details". Job status uses plain words ("Waiting for your Mac", "Needs attention"). Schedule runs and discovery runs use `reviewStatusLabel`, and schedule outcomes use `scheduleOutcomeLabel`, never the raw status. | Principles: no idle automation telemetry on collection pages. Raw statuses were unclear. |
| 2026-12-16 | Schedules list: each schedule is a soft panel with an On/Off tag, frequency and an Open button. "Edit draft" and "New schedule" are disclosures (`details`). New schedule starts open only when there are no schedules. | Collection first, creation behind a compact action. |
| 2026-12-16 | `StudioPageLoading` plus `loading.tsx` for jobs, schedules, bin and youtube. The Studio `error.tsx` and `StudioUnavailable` are Form. | There were no loading states and the error page used the old styles. |
| 2026-12-16 | `OnboardingScreen` (shared with CRM `admin/onboarding`) is Form: Form buttons, fields, tabs, panels and tags. Its logic is unchanged. | The Studio onboarding page is in Group 4. The CRM page picks up the same screen. |
| 2026-12-16 | `/studio/brand-profile` stays a re-export of `/studio/onboarding` (the sidebar links to it). It is not a redirect. | A nav entry points to it. Removing it needs a nav change. |

| 2026-12-16 | Added `fm-table-wrap` / `fm-table` (soft panel, no borders), `fm-kv` / `fm-kv-grid` (label and value pairs), `fm-tag--ok` / `fm-tag--warn`, `fm-link-strong`. CRM lists and detail pages use them. | Every CRM list needs a table and every detail page needs label/value pairs. |
| 2026-12-16 | CRM pages reuse `StudioTime` (Location zone when saved, else the browser's) for created, updated, follow-up and history times. The contact list, contact view, history timeline, pipeline card and company pages no longer use `date-fns` `format` for display. | One time helper. `format` renders in the server zone first and can mismatch on hydration. |
| 2026-12-16 | Contact list: search, view switch, scope, category, type, priority, sort and "More filters" sit on one row. Phones get a Filters sheet. The sort default now matches the server (`created_desc`; the filter used `updated_desc`, so the label was wrong). | One-row filters, content first. |
| 2026-12-16 | Pipeline cards have a "Move to" select, so a stage can change without dragging. A failed move shows an error and the card returns to its old stage. | Drag and drop was mouse only, and a failed save was silent. |
| 2026-12-16 | Company names in the list link to the company page (there was no link). Company not found shows an empty state, not a bare 404. | The company page was unreachable from the list. |
| 2026-12-16 | `ContactModal` shows a failure state with Try again and Close when the contact cannot load. | A missing contact closed the dialog but left the `@modal` URL in place. |

| 2026-12-16 | `StudioTime` and `formatStudioTime` have a `time` style (hours, minutes, seconds). Conversation, Live Assist and cockpit times use them. | One time helper. `toLocaleString()` rendered in the server zone first and could mismatch on hydration. |
| 2026-12-16 | The legacy redirect pages `admin/viewings/sessions` and `admin/viewings/sessions/[id]` are deleted. The sidebar's Live Assist entry now matches `/admin/live-assist` only. Their `_components` and `actions.ts` stay. | No redirects, clean moves. Nothing linked to the old URLs. |
| 2026-12-16 | A scripted recolour replaced raw palette colours (`bg-red-50`, `text-slate-500`, `dark:` pairs) in Conversations, Live Assist and Viewings with `form-*` names. `message-bubble-theme.ts` was reverted: WhatsApp green and SMS blue are channel identity and its tests assert them. | Principles: no one-off colours. Channel colours carry meaning. |
| 2026-12-16 | Contacts show as cards on phones (`ContactCard`, `fm-phone-cards`); the table stays from 620 px up (container query on the frame). The cards omit the Google sync button. | A sideways-scrolling table is unusable on a phone. |

| 2026-12-16 | Properties list: image-led cards are the default, a dense table is the option (`?layout=list`). On phones the list option also shows cards (container query). Search is live (debounced) and sits on one row with the views, Status, Sale or rent and More filters. Phones get a Filters sheet. Page size is 12. | Properties are visual. The old table hid the photo and showed raw codes. |
| 2026-12-16 | Removed two dead property filters: Owner (the owner list is always empty, `getUniqueOwners` returns `[]`) and Ref. No. (the page never read `reference`). **Reversed in Task 8** (see below): both are back and now work. | A filter that does nothing is worse than no filter. The owner said not to remove useful real-estate filters. |
| 2026-12-16 | Added `lib/properties/property-labels.ts`: plain words for status (Available, Under offer), website visibility (On website, Needs review, Hidden), source and feed check, plus price and rooms formatting. Prospecting has `prospectingReviewLabel` and `sellerTypeLabel`. Pages never show `ACTIVE`, `PENDING`, `FEED` or `processed`. | Raw codes were unclear. One mapping in one place. |
| 2026-12-16 | Added `fm-property-grid`, `fm-property-card`, `fm-property-media` and `fm-thumb` to `form.css`. The card title link covers the whole card (`::after`); the action row sits above it. | One card for the list, feed inbox thumbnails and prospecting. |
| 2026-12-16 | Delete property uses `FormDialog` and names the real consequence: photos, contact and company links, and viewings (the action also deletes viewings). Failure shows inside the dialog. | The old text said only that links were removed. |
| 2026-12-16 | Prospecting keyboard shortcuts (J, K, A, R, arrows) now ignore Cmd, Ctrl and Alt, open dialogs, menus and selects. A visible hint names the keys. | Cmd+R rejected the selected listing and blocked the reload. A and R fired while a dialog was open. |
| 2026-12-16 | Prospecting is two soft panels (feed and detail). On phones the page scrolls and the detail panel sits under the feed. The title lives in the layout; the triage view has no `h1`. The Contacts tab is called Sellers. | The old 45/55 split clipped on phones. |
| 2026-12-16 | The import page shows progress only once something runs. A stream that ends with no result shows "stopped before it finished" with Dismiss. The draft is already saved when the result arrives, so the button says "Review and edit the draft". The unused `onUpload` and its `uploadToCrm` call are gone. | A dropped stream left the page waiting for ever. The old button said Upload but only opened the edit dialog. |

| 2026-12-16 | Properties list: the **Owner** and **Ref. No.** filters are back under More filters (and in the phone sheet) and work on the server. Owner is the contact id (`?owner=`). It matches the contact's owner role in any letter case. The list comes from `listPropertyOwners` (contacts with an owner role on a property of this Location, at most 1000). Ref. No. is `?reference=`, partial and case-insensitive. The rules are one pure function, `ownerAndReferenceClauses` in `lib/properties/owner-reference-filter.ts`, with a test. `getUniqueOwners` is gone. | Owners are Contacts, so the filter needs the contact id, not a name string. |
| 2026-12-16 | Website content pages (`admin/content/**`) share `_components/content-head.tsx` (title, breadcrumb, actions), `content-client.tsx` (`DeleteContentButton`, `HeroImageField`) and `content-text.ts` (`saveFailureText`, `liveBase`). Favorites, Search and Submissions use one `ConfigPageForm`. Save results show next to the Save button, not only in a toast. | Four forms were copies of each other. The result was lost when the toast faded. |
| 2026-12-16 | Delete page and delete post ask first in a `FormDialog`, name the item, say its address stops working, and show a failure in the dialog. Before, one click on a red icon deleted at once and a failure was silent. Releasing a public domain uses a `FormDialog` with a typed RELEASE, not `window.prompt`. | UI principles: no native prompts, name the consequence, report failures inline. |
| 2026-12-16 | Saving a published post no longer resets its publish date. It keeps the first date and only unpublish then publish sets a new one. | Every save moved the post to the top of the blog. |
| 2026-12-16 | `/setup` (the GoHighLevel install page) is deleted, with its `/setup` entry in `middleware.ts`. `/marketing` and `/sim-relay` are rewritten in Form without GoHighLevel, Twilio prices or the fake phone demo. The marketing footer is Form, has no dead links and shows the current year. | Rule 8: no GoHighLevel claims. No redirects: nothing links to `/setup` any more. |
| 2026-12-16 | Admin home and Analytics use Form panels. The AI usage widget shows a failure with Try again (a failed load used to look like "no usage"), and unknown feature or action codes read as words. Analytics day labels format in UTC (they are calendar days) and conversion times use `StudioTime`. | A failed request and an empty month looked the same. |
| 2026-12-16 | Projects: table plus phone cards, one-row filters, Form dialog buttons and an inline error in the dialog. Completion dates format in UTC (they are dates, not moments). The unused `edit-project-dialog.tsx` is deleted. | The page used date-fns-free `toLocaleDateString` in the server zone, which can show the day before. |

| 2026-12-16 | One settings layout: `SettingsPage` (compact head, help line, actions) holding `SettingsCard`s (clear title, help text, rows) in `settings/_components/settings-ui.tsx`. `SettingsRow` is label and help on the left, control on the right. A card with `danger` is the danger zone. The section nav is the shell's settings menu; the `/settings` index groups the same sections (You, Brand, AI and devices, Estio CRM features, Data and storage). New CSS: `fm-set*`. | Every settings page had its own heading size, card style and feedback. One layout means one set of states. |
| 2026-12-16 | `settings-controls.tsx`: `SaveButton` (working state), `SaveNote` (alert for a failure, status for success, next to the button) and `ConfirmFormAction` (a button that opens a `FormDialog` naming the consequence, then submits). It replaces `window.confirm` for removing a member, leaving a brand and removing a voice. | UI principles: no native prompts, report results inline. |
| 2026-12-16 | A control that sets a state shows the state once and offers the inverse. Browser push shows an "On" tag and a "Turn off" button (or "Off" and "Turn on"). The old card showed "Enabled" beside a "Disable" button. | State shown twice was noise. |
| 2026-12-16 | Stored secrets never reach the browser. The credential edit page passed the whole `ScrapingCredential` row (encrypted password and Playwright session cookies) to a client component. It now passes `{ id, authUsername, status, hasPassword }`. The password field shows "Saved" with a Replace button. | Principle: never show stored secrets. The cookies and ciphertext were in the page payload. |
| 2026-12-16 | `settings/prospecting/layout.tsx` returns 404 for the Substo realm. Estio-only CRM pages (contacts, conversations, live-assist, property-media) already did. Their lead lines say "Estio CRM only". The GoHighLevel entry on Location data and the GoHighLevel calendar and email warning on Team show only when `isGhlIntegrationEnabled()` and the location is linked. | A generic Substo business must not see real-estate or GoHighLevel controls. |
| 2026-12-16 | Prospecting forms validate on the client (name, addresses must be `http(s)`, whole-number delays, cap of 1 or more) and show failures inline. They no longer use `alert()`. Connection, account and task each have a delete in a danger zone, with a dialog naming the cascade. Stored codes read as words through `prospecting/_components/labels.ts`. | The old forms sent `NaN` for blank delays and failed silently. The delete actions existed with no UI. |

| 2026-12-16 | AI settings: one frame (`ai/_components/ai-page.tsx`: title, one line, AI tabs, cards). The text page keeps its existing ordered list (move up, move down, remove, restore default). Its lead says connected subscriptions and on-device models come first, then fallbacks you add. Providers come from `AI_CONNECTION_KINDS`; nothing is added or hard-coded. | The owner's principle is one ordered preference list. The reorder backend already existed. |
| 2026-12-16 | A key is "Saved" with Replace and Disconnect, never a masked value or its last characters. This holds on AI Connections, Gemini, OpenAI API and the platform list. Disconnect asks in a `FormDialog` that names where requests go next. | Principle: never show stored secrets. |
| 2026-12-16 | Leak fixed: `getWhatsAppSettings` returned the Meta webhook verify token to the browser and the page printed it. It now returns `hasWebhookSecret`. The page shows "Saved" and a Replace button, which makes a new token and shows it once so it can be copied into Meta. Saving with no token keeps the saved one (before, an empty field cleared it). | Same class of leak as the Group 9 credential page. Audited the other pages: Old CRM, Google, Microsoft, ChatGPT, SMS Relay and Provider Sync send only booleans or non-secret fields. |
| 2026-12-16 | The GoHighLevel integration page and its index entry show only when `isGhlIntegrationEnabled()`. The page 404s otherwise. Integrations are not in the Substo page set, so Substo never reaches them. | Realm split. |
| 2026-12-16 | `SettingsPage` children are optional. Integrations have crumbs back to the index. `WhatsAppNav` is a client nav with `fm-tab`. The SMS Relay page keeps its own inline styles, now mapped to Form variables, inside a Form page column (`sms-relay/layout.tsx`). | One layout. The 1500-line device page was not rewritten. |
| 2026-12-16 | Devices: "Recent work on this Mac" (speed, swap, memory) sits behind a disclosure and shows only when there is work. | Principle: no idle telemetry. |

| 2026-12-16 | Build uses Form classes from `build/ui.ts` (`btn`, `solid`, `field`, `label`). Panels are `bg-form-soft`, status colours are `form-*` names, fields are `fm-field`. `window.confirm` is gone: `ConfirmButton` (`build/confirm.tsx`) opens a `FormDialog` for "Try again" on a stale lease and for Deploy. The conversation-first layout is unchanged. | Same parts as the rest of Form. Native prompts are not used. |
| 2026-12-16 | `lib/auth/clerk-appearance.ts` themes Clerk with Form variables. It is set once on `ClerkProvider` in `auth-wrapper.tsx`, so sign-in, sign-up and the profile dialog share it. Parts in a portal outside `FormScope` use the light fallback values. | One place to change Clerk's look. |
| 2026-12-16 | Delete location (platform) uses `FormDialog`; a failure shows in the dialog, not only a toast. The overview shows an empty state, a Clear search link and times through `StudioTime`. | UI principles. |
| 2026-12-16 | Privacy and Terms keep their legal wording, including the GoHighLevel integration disclosures. Only their layout is Form (`fm-legal`). | Changing legal text is not a design task. |
| 2026-12-16 | Contact Viewings tab (`components/tasks/contact-viewing-manager.tsx`) uses Form: one primary action and a More menu on each card, `fm-tag` status tags (`fm-tag--info` and `fm-tag--notice` added), one location notice, `FormDialog` delete confirm. Not checked in a browser. | UI principles: one primary action; no raw palette colours. |
| 2026-12-16 | Contact Tasks tab (`components/tasks/contact-task-manager.tsx`, `task-detail-dialog.tsx`, `task-editor-dialog.tsx`) uses Form: one Add task button, `SegmentedControl` filter, `fm-tag` tags from `task-tone.ts`, `FormDialog` delete confirm, Form-scoped dialogs. Not checked in a browser. | UI principles: confirm destructive actions; no raw palette colours. |
| 2026-12-16 | Contact details form and History tab (`contact-form.tsx`, `history-tab.tsx`, tab triggers in `edit-contact-dialog.tsx`) use Form: one scrolling `fm-tabs` row replaces the grid that broke at 7 tabs, sentence-case labels, Form section headings, `FormDialog` delete confirm replaces `window.confirm`, `form-added-*` requirement change boxes. Not checked in a browser. | Fix: tab bar broke with Viewings, Tasks and History. No raw palette colours. |

## Follow-ups for later groups

- Group 6, 7: pages that pass `className` to `QuickAssistStartButton` (`contact-viewing-manager.tsx`) may need a Form variant.
- Every group: pages now sit inside the Form bridge. Replace one-off colours (`bg-blue-50`, `text-slate-*`, gradients) with `form-*` names as each page is polished.

- CRM `admin/onboarding`: `OnboardingScreen` sets its height with `100dvh - 4.5rem`. The CRM frame adds its own padding, so check in a browser that the page does not scroll by a few pixels.
- Database: schedule daily times need a per-Location zone (`studio_save_schedule` takes none). Until then the form names the zone.
- The Bin erasure receipts (`knowledge-erasure-status.tsx`), `SubjectRemoval`, `SourceLifecycleButton` and `KnowledgeErasureControl` are Knowledge parts and keep their old styles. Restyle them with the Knowledge pages.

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

### Task 4: Studio other (2026-12-16)

Commit: f5b80c73. Deploy: see the report in the thread (groups 3 and 4 together).

Pages: Studio home, YouTube discovery, schedules (list, detail, imported run, discovery run), jobs, reconciliation, bin (with privacy erasure), onboarding (brand-profile), related-history, record links, record extract, retired invite link. Shared parts: `ComputerReadiness`, `BinRestoreButton`, `BinPurgeButton` (Form dialog, danger button), job buttons, schedule and run forms.

Fixed: schedule and discovery runs showed the raw job status; the home page hid a failed library read behind the "start your collection" empty state; the YouTube "No results" and the empty approved-channel list had no copy; the schedule detail showed internal outcome codes ("queued", "inputs_changed") and ISO timestamps; the jobs page showed worker telemetry, attempt counts and usage on every row; the bin showed a bare "empty" line; the record links page had no empty state for a page past the end; the extract page was a bare link plus a sentence; dead Run-now and Turn-on loading labels now use `loading` on the button; the YouTube link in results announces that it opens a new tab; review pages no longer use `Asia/Nicosia`.

Not changed: Knowledge parts inside the bin (see follow-ups); the schedule zone (see decision log); the Library-card renderer (done in Task 2).

Verified: `tsc` shows no errors in touched files; tests for time formatting, schedule policy, reconciliation page markup, route context and Form tokens pass. Not verified: pages in a browser (populated, empty, phone, keyboard). The pages need a signed-in Studio session and database. Time zone display needs a check on a Location with a saved zone.

### Task 5: CRM Contacts and Companies (2026-12-16)

Commit: see `git log` (subject "Polish CRM Contacts and Companies to Form"). Not deployed.

Pages: contacts list (table and pipeline), contact view and edit pages, the `@modal` view and edit routes, companies list, company page. Parts: filters, row, view, history timeline, pipeline board and card, add/edit/delete company dialogs, feed list rows, loading and error pages for both areas.

Fixed: five TypeScript errors in `admin/contacts` (`contact-form.tsx` x2, `actions.ts` x3, plus `lib/contacts/merge.ts`; types only). The `saveSharedContact` error path used `access` and `location.id` outside their scope. A race on a duplicate phone would have thrown a ReferenceError. It now recovers as the code intended. Also fixed: wrong sort label, dead company link, silent pipeline failure, mouse-only pipeline, duplicate Status field and `undefined - undefined` price on the contact view, raw action codes in the history timeline, and no empty, loading or error states.

Not changed: `ContactForm` fields (shadcn parts that follow the bridge), Google and Outlook sync managers, merge dialogs, `contact-types.ts` stage colours, and the XML feed wizard. The contact page has no message timeline (WhatsApp messages live in Conversations, Group 6). The list is a table with horizontal scroll on phones, not a card list.

Verified: `tsc` shows no errors in touched files (the only `admin/contacts` hit is the stray `tmp/test_check_contacts.ts`). Form token tests pass. `npm run build` compiles, lints and collects page data. It stops at static export of `/sso/handshake` because this worktree has no Clerk keys (`.env` is absent, a placeholder `DATABASE_URL` was used). `lib/contacts/contact-page-contract.test.ts` had two failures at HEAD ("All location" copy and the Team page test). Both remain. Not verified: pages in a browser (populated, empty, phone, keyboard).

### Task 6: Conversations, Live Assist, Viewings (2026-12-16)

Commit: see `git log` (subject "Polish Conversations, Live Assist and Viewings to Form"). Deploy with group 5: see the report in the thread.

Pages: inbox shell (scope bar, empty list states per view, loading and error pages), WhatsApp import wizard (`conversations/import`), Live Assist list (Form tabs, rows, plain status words, trash dialog, loading and error), Live Assist session and the viewing cockpit (recoloured, plain words for consent, mode and connection, shared times). Follow-ups from group 5: the contact view has a Conversations section that opens the latest conversation in the inbox; Contacts show as cards on phones.

Fixed: types only in `admin/conversations` (see below); the realtime hook never destructured `onScheduledMessagesChanged`, so the first scheduled-message event would throw a ReferenceError; `message-image-group` read a theme field that did not exist; raw codes (`not_required`, `assistantLiveTranslate`, transport status) on the session pages; the Live Assist trash action used `AlertDialog`/tooltip parts and showed raw status; the import wizard's upload area could not be reached by keyboard, accepted only lower-case `.txt`, and counted the sender who exported as skipped. Removed stray `tmp/test_check_contacts.ts` (no references).

Type fixes (no behaviour change except the two noted): `selectedModel` on the composer send args, `ActivityLogEntry` handler type, draft stream result narrowing, `Submitted` outbound label, `decisionContext` on campaign evidence, nullable `contactId`, nullable `chat.phone`, Google and paste-lead result casts, contact rows typed in `actions.ts`, viewing contact and property non-null, regex `s` flag replaced by `[\s\S]`, tests cast through `unknown`. Noted: media kind `video` is cast to `WhatsAppOutboundKind` (a type gap, the sender may not support it); `ghl_integration_paused` is cast to `ChannelUnavailableReason`.

Not fixed: five `app/api/admin/conversations/**/processing/route.ts` type errors (outside the page group). Not changed: the inner inbox parts (composer, bubbles, coordinator, campaigns dialog, selection actions) only follow the Form bridge and recolour; `quick-field-assist` and the cockpit layouts.

Verified: `tsc` shows no errors in `admin/conversations`, `live-assist`, `viewings` or `contacts` (only stale `.next/types` for the two deleted pages, which a build regenerates). Theme, body and format-time tests pass. Test files that need a database or `server-only` fail as before (`use-chat-window-selection-batch`, `use-conversation-composer-channel`, `use-conversation-realtime-events`, `workspace-core-loading`); the STO indicator test expects an `/admin/settings` path the component never had. Not verified: pages in a browser (populated, empty, phone, keyboard).

### Task 7: Properties and Prospecting (2026-12-16)

Commit: see `git log` (subject "Polish Properties and Prospecting to Form"). Not deployed (the next task deploys).

Pages: property list (cards and dense list, filters with a phone sheet, loading, error, empty and filtered-empty states, delete dialog, edit dialog with a not-found notice), property view (photo-led, label and value sections, shared time helper), property edit page, not-found page, import (web page and pasted text, progress, review table, refine dialog), Feed inbox (filters, bulk bar, table and phone cards), Prospecting (layout, triage view, feed cards, loading and error). `print-preview` has no page of its own (`_components/print-preview-viewer.tsx` only), so it was not changed.

Fixed: the edit dialog opened as "Add Property" when the property id in the URL did not exist; two dead filters (Owner, Ref. No.); `deletePropertyAction` copy did not mention viewings; `undefined` price on the view page; raw `ACTIVE`, `PENDING`, `FEED`, `UNCHANGED`, `processed` and seller-type codes; times used `toLocaleString` (now `StudioTime`); the import page could wait for ever when the stream ended without a result; Cmd+R rejected a prospect; feed inbox "Publish as Draft" label (now "Move to draft"); empty feed inbox gave no hint that no feed is connected; bulk action that changed nothing said nothing; prospecting empty state said "All caught up" even when filters hid everything; no error state for prospecting or the feed inbox.

Type fix (one error in the page folders): `print-actions.ts` duplicate-draft passed `null` to Json columns. Prisma rejects a plain `null` there at runtime, so duplicating a draft with empty settings would have thrown. The fields now use `?? undefined`, which stores the same database NULL. Other `lib/properties` type errors (`print-designer.test.ts`, `safe-remote-image*.ts`) are outside the page folders and remain.

Tests: new `lib/properties/property-labels.test.ts`. `lib/leads/prospecting-ui-contract.test.ts` updated for the new markup (heading in the layout, native checkboxes, select-all label). Four test files need `DATABASE_URL` and fail here as before (`agency-company-linker`, `prospecting-access`, `print-designer`, `public-url`).

Not changed: `PropertyForm`, the AI image enhance dialog, mask editor, print designer and print preview, translation panel, and the inner prospecting detail panels (`prospect-detail-panel`, `contact-detail-panel`, `scrape-listing-dialog`, `company-link-dialog`). They follow the Form bridge; their raw palette colours were mapped to `form-*` names by script and their seller-type colours were dropped (the label carries the meaning). The photo viewer on the edit form keeps its own layout. Public site links still use `http://` (as before).

Verified: `tsc` (8 GB heap) shows no errors in `admin/properties`, `admin/prospecting`, `components/properties`, `lib/leads` or `components/form`. Form, label and prospecting tests pass. `npm run build` passes (compile, lint, all pages) with a dummy `DATABASE_URL` and a placeholder Clerk publishable key (`pk_test_Y2xlcmsuZXhhbXBsZS5jb20k`), which fixes the `/sso/handshake` stop noted in Task 5. Not verified: pages in a browser (populated, empty, phone, keyboard). They need a signed-in session and a database.

### Task 8: Admin content, website and misc (2026-12-16)

Commit: see `git log` (subject "Polish admin content, website and misc to Form"). Deploy with group 7: see the report in the thread.

Pages: Pages list, page editor (with AI import behind a disclosure and a preview), Home editor, Favorites, Search and Submissions editors, Blog posts list and editor, Website publishing (Estio domains and Substo address), Website appearance, Website menus, Projects, Analytics, admin home with the AI usage widget, `/marketing`, `/sim-relay`, the marketing footer. Added `admin/content` loading and error pages. `admin/onboarding` already renders the Form `OnboardingScreen`.

Follow-up from group 7: Owner and Ref. No. filters on `admin/properties`, server side, with a test (`lib/properties/owner-reference-filter.test.ts`).

Fixed: delete page and delete post had no confirmation and failed silently; a post's publish date reset on every save; a post id that did not exist opened a blank "New Post" form; releasing a domain used `window.prompt`; raw domain codes (PENDING, CANONICAL); a failed AI-usage load looked like "no usage"; stored the Favorites, Search and Submissions result only in a toast; a dead `/setup` link on `sim-relay`; GoHighLevel and Twilio claims; a fabricated "98% online" device demo; footer links that went nowhere; the Switch for public listings had no name.

Not changed: the block editor, the AI actions, the appearance form's inner fields and the menu builder. They follow the Form bridge and their raw palette colours were mapped to `form-*` names by script. The public website keeps its own theme, including the page preview.

Verified: see the thread report. Not verified: any page in a browser (populated, empty, phone, keyboard).

### Task 9: Settings general (2026-12-16)

Commit: see `git log` (subject "Polish Settings (general) to Form"). Not deployed (the next task deploys).

Pages: `/settings` index, General, Team (Estio and Substo), Notifications, Conversations, Contacts, Live Assist, Property media, Location data, Media, Voices, and Prospecting (list, new and edit connection, new and edit account, new and edit task). The settings layout "Select a Location" state is Form.

Fixed: credential edit page sent the encrypted password and session cookies to the browser; connection list showed "Auth Configured: No" for every connection (the fields are on credentials, not connections); prospecting forms used `alert()`, sent `NaN` for blank delays and had no way to delete a connection, account or task; Team showed a GoHighLevel email warning and calendar controls to locations without GoHighLevel; leaving or removing a member used `window.confirm`; the browser push card showed "Enabled" and a "Disable" button; quiet-hour inputs stayed active when quiet hours were off; the media trash Restore button appeared only on hover (not on touch or keyboard) and used `confirm()` to purge; Location data put the destructive analytics reset first; the Conversations page told users to look "above" for a model that was not there; property media said "add a Gemini key" without a link or a "Saved" state; raw codes (`bazaraki`, `every_6h`, `rate_limited`, `needs_auth`, `css_selectors`) read as words; raw palette colours were mapped to `form-*` names by script.

Types: no TypeScript errors remain in the Group 9 folders. The only `settings` errors are `integrations/ghl/page.tsx` (two, Group 10) and the stray `tmp/check-action2.ts`.

Tests updated for new markup: `location-data/page.contract.test.ts`, `computer/page.test.ts` (layout dependencies). The Team contract tests pass.

Not changed: Skill runtime panel, Lead intelligence run controls, run history and deep run panels (inner parts, recoloured only), the invite, edit, offboarding and calendar dialogs, and the stray duplicate files `team/_components/* 2.tsx` (a test lists `team-member-card 2.tsx`).

Verified: see the thread report. Not verified: pages in a browser (populated, empty, phone, keyboard). They need a signed-in session and a database.

### Task 10: Settings AI, integrations, computer, account (2026-12-16)

Commit: see `git log` (subject "Polish Settings AI, integrations and devices to Form"). Deployed with group 9: see the report in the thread.

Pages: AI (text and order, connections, voice, music and sound effects, images, character), Devices (computers and mobile), Integrations index, Gemini, OpenAI API, ChatGPT subscription, GoHighLevel, WhatsApp (overview, linked phone, Meta business, Twilio notice), Google, Microsoft, Old CRM, Provider sync, Connected devices (SMS Relay). `account/connections` is a three-route re-export of an OAuth plumbing handler with no page, so it was not changed.

Fixed: Meta webhook verify token reached the browser; saving Meta settings with an empty token cleared it; types in `integrations/ghl` (the page is rewritten, with a client disconnect that no longer returns a value to a form `action`); `window.confirm` on ChatGPT and the key forms; disconnect had no consequence text; the AI tab order put Connections before the main page. Deleted `tmp/check-action2.ts` (no references).

Not changed: inner parts of Google, Microsoft, Old CRM, Meta and Linked phone (shadcn parts follow the Form bridge; raw palette colours were mapped by script). The SMS Relay page layout. The device `when()` still formats in `Asia/Nicosia`.

Tests: updated `settings/computer/page.test.ts`, `whatsapp-routes.contract.test.ts`, `platform-status.test.tsx`. They pass (the platform test needs a global `React`, as before). `key-budget-forms` and `location-ai-settings` tests fail as before (`mock.module`, `server-only`).

Verified: `tsc` shows no errors in the touched folders. Not verified: pages in a browser.

### Task 11: Platform, auth, legal (2026-12-16)

Commit: see `git log` (subject "Polish Platform, auth and legal pages to Form"). Not deployed.

Pages: platform overview, Build (workspace, talk, product, progress, playbook), sign-in, sign-up, My profile, Privacy, Terms, user-session-ended page, WhatsApp bridge, GoHighLevel authorize page, print-preview toolbar. The Design page is unchanged.

Fixed: Build and deploy confirms used `window.confirm`; the delete-location failure showed only in a fading toast; the WhatsApp bridge said "Login cancelled" for a missing opener and showed a dead button when the SDK did not load; the sign-in ticket error was raw red text; platform times were fixed to UTC. Emoji icons in Build rows are Lucide icons.

Not changed: Clerk's own inner markup beyond `appearance`; the legacy `(auth)/user-profile` redirect (a contract test requires it).

Tests: `profile.contract.test.ts` updated and passing. `substo-crm-isolation.test.ts` has 2 failures in files outside this group (settings AI actions, push subscription). `lib/build/experience.test.ts` fails on a WhatsApp route entry, not touched here. The build needs a dummy `DATABASE_URL` in a worktree without `.env`.

Verified: `tsc` (no errors in touched files), tests above, full build. Not verified: pages in a browser.

Contact Google and Outlook sync dialogs (`admin/contacts/_components/{google-sync-manager,google-contact-import-dialog,outlook-sync-manager}.tsx`, shared `sync-notice.tsx`): done (Polish contact Google and Outlook sync dialogs to Form). Fixed dead `/admin/integrations` links, brand name per realm, unlink confirm.

Contact merge dialogs (`admin/contacts/_components/{merge-contact-dialog,crm-merge-dialog}.tsx`): done (Polish contact merge dialogs to Form). Deleted unused `ai-contact-analyzer.tsx`. Not verified in a browser.

Property form frame and Details, Pricing, Location, Specs, Publish tabs (`admin/properties/_components/property-form.tsx`): done (Polish property form frame and first five tabs to Form). Shared `formTabsListClass`/`formTabTriggerClass` moved to `components/form/tabs.ts`. Media, Stakeholders and Notes tabs still to do. Not verified in a browser.

Property form Media, Stakeholders and Notes tabs (`admin/properties/_components/property-form.tsx`): done (Polish property form media, stakeholders and notes to Form). Whole file now free of raw palette colours. Replaced a tenant domain in a placeholder with example.com. Not verified in a browser.

Property form helper panels (`admin/properties/_components/{property-translation-panel,add-company-dialog,contact-dialog}.tsx`): done (Polish property translation panel and quick-add dialogs to Form). Quick-add dialogs now use FormDialog with Form buttons; a custom `trigger` on ContactDialog is wrapped in a click-forwarding span. Not verified in a browser.
Property AI listing photo editor dialog (`admin/properties/_components/property-image-enhance-dialog.tsx`): done (Polish AI listing photo editor to Form). Dialog content wrapped in FormScope, labels in sentence case, section headings now h3, notices use Form notice/added/danger tokens, footer uses FormButton ghost. Canvas, mask and AI logic unchanged. Not verified in a browser.
SSO connect pages (`sso/init`, `sso/check-permissions`, new `sso/_components/sso-status.tsx`): done (Polish SSO connect pages to Form). One shared centred status card; debug lines now in a closed "Technical details" disclosure shown only when there are lines. Handshake, timeouts, redirects and API calls unchanged. Not verified in a browser.

Remove unused UI components: deleted 15 files with no importers (landing-page, domain/dns-instructions, 5 homepage marketing blocks, loading-spinner, not-authorized, Icons, video-player, 4 Finder "2" duplicates in settings/team). tsc errors 294 before, 294 after. Not verified in a browser.

Studio workspace editors (`app/(main)/studio/_components/{workspace/{timeline-view,player-stage,storyboard-panel},agent-chat,agent-workspace,video-transcription-panel,video-slide-timeline,related-youtube-videos}.tsx`): done (Finish Form pass on Studio workspace editors). Status colours use form-added-text/notice/danger, timeline clips use Form tones, boxes use bg-form-soft without borders, small text is text-xs, kind chips use fm-tag. Controls keep their borders. Logic unchanged. Not verified in a browser.

Conversations thread view (`app/(main)/admin/conversations/_components/{chat-window,conversation-composer,message-selection-actions,message-audio-attachment,message-bubble-chrome,message-shared-contact-cards,conversation-list-row,activity-log-entry}.tsx`): done (Form type scale for Conversations thread view). All text-[9/10/11px] is now text-xs, caps micro-labels are sentence case, and the delete-note confirm is a FormDialog. Composer selects widened by about 12px. Logic unchanged. Not verified in a browser.

Conversations panels and dialogs (`app/(main)/admin/conversations/_components/{property-match-campaigns-dialog,coordinator-contact-overview-card,task-suggestion-funnel-metrics,coordinator-mission-control,coordinator-trace-modal,contact-requirement-proposals,contact-verification-proposals,viewings-suggestion-dialog,group-members-list,coordinator-panel,global-task-list,suggested-response-queue}.tsx`): done (Form type scale for Conversations panels and dialogs). All text-[9/10/11px] is now text-xs, caps micro-labels are sentence case, and the global task list uses the shared Form priority tag. No fixed widths needed changes. Logic unchanged. Not verified in a browser.

Prospecting detail panels and dialogs (`app/(main)/admin/prospecting/_components/{contact-detail-panel,prospect-detail-panel,company-link-dialog,scrape-listing-dialog}.tsx`): done (Form type scale for prospecting panels). All text-[9/10/11px] is now text-xs, caps micro-labels are sentence case, small Badge chips are fm-tag spans, keyboard hints use Form Kbd, seller type tag uses fm-tag, "Open details" has no arrow. Logic unchanged. Not verified in a browser.
- Live viewing session cockpit and Quick field assist (`app/(main)/admin/viewings/sessions/[id]/_components/{viewing-session-cockpit,quick-field-assist}.tsx`): done (Form type scale for live viewing cockpit). All text-[9/10/11px] is now text-xs, caps micro-labels are sentence case, 72px language buttons widened to 84px, h-6 buttons raised to h-7. No Badge chips present. Logic unchanged. Not verified in a browser.
- Settings run panels (`app/(main)/settings/prospecting/_components/{deep-runs-panel,run-history-panel}.tsx`, `app/(main)/settings/_components/crm-features/skill-runtime-settings.tsx`): done (Form type scale for settings run panels). All text-[10/11px] is now text-xs, caps micro-labels are sentence case, small chips and run status chips are fm-tag tones (succeeded ok, failed warn, running/queued/starting info, partial notice, cancelled plain). No fixed widths or h-5/h-6 controls to adjust. Logic unchanged. Not verified in a browser.
- Remaining small fixes (`admin/companies/_components/feed-builder/feed-wizard.tsx`, `admin/content/pages/_components/block-editor.tsx`, `admin/content/website/appearance/site-settings-form.tsx`, `settings/integrations/{microsoft,sms-relay,whatsapp/meta}`, `components/ai-cost-badge.tsx`, `components/media/MediaGalleryDialog.tsx`, `admin/_components/admin-navigation.tsx`): done (Form fixes for feed wizard, website editor and integration settings; removed dead "Listings Inbox" nav link)
- Property print designer dialog (`app/(main)/admin/properties/_components/property-print-designer-dialog.tsx`): done (Polish property print designer to Form). All text-[9/10/11px] is now text-xs, caps micro-labels and Title Case labels are sentence case, Badge chips are fm-tag spans, layout thumbnails use Form tones, draft number buttons use Form ink/soft. No fixed-width clipping risks found. `property-print-preview.tsx` untouched. Logic unchanged. Not verified in a browser.
- Website editor labels (`admin/content/pages/_components/block-editor.tsx`, `admin/content/website/appearance/site-settings-form.tsx`, `admin/properties/_components/property-form.tsx` keys/financial/agreement labels): done (Sentence case for website editor and property agreement labels). Title Case labels, headings, buttons, placeholders and options are sentence case; proper nouns kept. No raw palette colours, tiny text or window dialogs were present. Logic unchanged. Not verified in a browser.
- Settings labels (`settings/integrations/{whatsapp/meta/meta-settings-client,old-crm/page,google/automation-settings}.tsx`, `settings/_components/crm-features/{skill-runtime-settings,crm-feature-settings-form}.tsx`, `settings/team/_components/edit-team-member-dialog.tsx`): done (Sentence case for remaining settings labels). Title Case labels, headings, buttons, placeholders and options are sentence case; proper nouns kept. No raw palette colours, tiny text or window dialogs were present. Logic unchanged. Not verified in a browser.
- Conversations parts, SSO bridge, small components (`admin/conversations/_components/*`, `sso/{bridge,popup-callback}/page.tsx`, `property-image-ai-tags.tsx`, `onboarding-modal.tsx`, `deploy/live-deploy-guard.tsx`): done (Finish Form colours in Conversations parts, SSO bridge and small components). text-[9/10/11px] is now text-xs, raw palette colours use form-* tokens, SSO pages use SsoStatus, Title Case labels are sentence case. Logic unchanged. Not verified in a browser.
- Final sweep (34 files across settings, studio, admin contacts/properties/conversations/companies/projects/build, `components/{editor,media}`): done (Final Form sweep of remaining leftovers). Last text-[10/11px] is now text-xs, last raw palette colours use form-* tokens, last Title Case labels are sentence case; proper nouns and "Live Assist" kept. Logic unchanged. Not verified in a browser.
- My connections (`app/(main)/account/connections/page.tsx`): done (Polish My connections to Form). Uses SettingsPage/SettingsCard, FormButton, fm-tag and fm-set-status. The 14 "Planned" tiles are now one fm-meta line. Form actions, field names and data loading unchanged. Not verified in a browser.
- SSO handshake (`app/sso/{handshake,verify}/page.tsx`, `app/sso/layout.tsx`, `lib/auth/sso-handshake-target{,-policy}.ts`): done (Restrict SSO handshake to verified site domains). The handshake now creates a ticket only for an https, no-credentials, default-port tenant domain that passes `isPublicSiteDomainAuthorized`; estio.co/www.estio.co and unknown hosts show "This sign-in link is not valid." The verify page accepts only same-site `redirect_url` paths. All states use `SsoStatus`; layout drops the gray wrapper. `any` removed. Policy unit test added. Not verified in a browser.
- Public Support (`app/(public)/support/page.tsx`): done (Polish public Support page to Form). Uses FormScope, FormPage, fm-panel, FormButtonLink. Removed the dead `/docs` Documentation card (404); added Policies links to `/privacy-policy` and `/terms-of-service`. One Email block with a 1-working-day reply note. `(public)/layout.tsx` had no raw colours and is unchanged. Not verified in a browser.

## Route inventory (2026-12-16)

All 161 `page.tsx` routes, by area. "Polished" means the page or the components it renders were changed by a Form polish commit listed above.

| Area | Routes | Status |
|---|---|---|
| CRM: admin (contacts, properties, companies, projects, conversations, content, analytics, live-assist, prospecting, platform/Build, user-profile, onboarding) | 37 | Polished |
| Settings (ai, integrations, prospecting, general, team, media, voices, notifications, computer, location-data) | 39 | Polished; contacts, conversations, live-assist and property-media are redirect-only pages |
| Studio (content, library, records, jobs, schedules, youtube, bin, select, invite, related-history, onboarding, brand-profile) | 31 | Polished; brand-profile is redirect-only; schedules also got the Location time-zone fix |
| Studio Knowledge | 9 | Out of scope (owned by the Knowledge v2 thread) |
| Account (`/account/connections`) | 1 | Polished |
| Auth and SSO (sign-in, sign-up, user-profile, sso/*, oauth/authorize, support-access-invalid, select-location) | 12 | Polished; sso/handshake and verify got the domain allowlist fix |
| Legal, support and utility (privacy-policy, terms-of-service, `/support`, whatsapp-bridge, sim-relay, print-preview, marketing, `/`, dashboard) | 9 | Polished; `/` and dashboard are redirect-only |
| Tenant public sites (`(public-site)/[domain]`, `(public)/[domain]`, `(substo-site)/sites`) | 20 | Out of scope (tenant-designed sites) |
| Embeddable widgets (`widget/*`) | 3 | Out of scope (tenant-styled embeds) |
| Form bridge for shadcn primitives (`components/ui/{button,card,input,textarea,select}` + `form.css` bridge block) | ~120 files | Done; scoped to `.form-scope`, tenant sites and widgets unchanged |
| estio.co public pages (`/`, `/marketing`, `/privacy-policy`, `/terms-of-service`, `/support`) | 5 | Moved to the platform Location's builder site; hard-coded pages, `components/homepage` and `components/marketing` deleted; seed with `scripts/seed-platform-site.ts` (run `--apply` on release) |
| Platform administrator Location access (header switcher, `platform-access-banner`) | 2 | Done 2026-12-16; a platform administrator opens any Estio Location as themselves (ADMIN, audited) or as a member; switcher and banner use Form |
| substo.com public pages (`/`, site paths) | root | Served from the substo platform Location's builder site (reserved slug `substo`, rewritten to `/sites/substo`); one platform Location per realm (`20261219285000`); seed `scripts/seed-platform-site.ts --realm substo` (run `--apply` after the migration deploys); audit FK on Location is now CASCADE |
| 2026-12-16 | Sign-in, sign-up and oauth/authorize use a minimal `AuthFrame` (logo, theme toggle, legal links on estio only, copyright). `page-wrapper`, `navbar` and `footer` are deleted, with the newsletter form (subscribers table and `subscribe` action left untouched). `/sim-relay` moves to the builder (seed page `sim-relay`, run `--apply` on release). The Clerk card logo follows the theme. | Rule: public content comes only from the website builder. |
| 2026-12-16 | Website editor (`/admin/content/pages/*`, navigation, appearance): one ink primary per view, secondary buttons use the soft fill, coloured button fills and idle `shadow-sm` removed; floating toolbar, drag overlay, segmented active tab and tenant preview button keep their shadow or colour. | Rules: one dark primary; soft fills, not shadows. |
| 2026-12-16 | Conversations panels (`admin/conversations/_components`): one ink primary, secondary buttons use the soft fill, coloured button fills and idle shadows removed; panels use the soft fill; campaign source toggle uses `SegmentedControl`; undo toast and selection toolbar keep their shadow. | Rules: one dark primary; soft fills, not shadows. |
| 2026-12-16 | Last idle shadows removed: prospecting listing card hover, property image dialog usage card, rich text editor field (now soft fill, Form field radius). Raised segment shadows stay. | Rule: shadows only for parts that float. |

## Verification pass

- 2026-12-16 | App shell (sidebar, header, menus, tenant selector, bell) | OK, fixed 2 | Nothing lost: both brands' nav entries, gating, `.form-bridge` on portals, button triggers for avatar and bell, impersonation end, inert "Setup pending" rows and the combined tenant selector with View as and Open all check out in code; app-shell and form tests pass. Fixed: phone menu settings footer used a border (now soft fill); sidebar hover no longer fills the inert "Setup pending" rows. Not verified in a browser. The bell no longer shows the Push or In-app delivery tags (display only).
- 2026-12-16 | Location selector and Studio select | Fixed 4 | Labeled platform access on both selectors, applied Form pills and wrapped long names, fixed the pending state on browser Back and removed the duplicate Studio Form scope. Selector fixtures and the dummy-key build passed. TypeScript matched all 244 baseline errors. The test run matched the baseline with 103 passes and four failures. Signed-in browser checks were unavailable. The existing Studio action has no platform-access audit write.
- 2026-12-16 | Studio Library browse | Fixed 5 | Restored the Add source trigger and focus return, kept one primary in the empty view, fixed the desktop and phone filter triggers, kept Archive errors in view, and corrected delete progress and long text. The review confirmed the cascade choices, adaptive refresh and Knowledge 4.6–4.8 import behavior. The 1280 px light and 390 px dark fixtures passed. The related test run had 65 passes and the same two baseline server-only failures. The dummy-key build passed. TypeScript had the same 244 baseline errors. The live page required sign-in.
- 2026-12-16 | Studio Library source detail | Fixed 7 | Nothing lost: tabs and jump links, transcript, slides, summary, Knowledge line, import steps, notes save and the Knowledge 4.6–4.8 video flow (destinations, takeaways, corrections) all check out in code. Fixed leftover borders and raw fills: cited passage, setup notices, transcript details, video takeaways, more-links, provenance (soft fills); assistant composer, options, mode chips and selection bar (Form field, ink chip, soft fills); sections alert (notice fill). Source-assistant policy tests pass (14). Dummy-key build passed. TypeScript kept the 244 baseline errors. Not verified in a browser.
- 2026-12-16 | Studio Content home, create and record workspace | Fixed 4 | Nothing lost: content home filters and empty states, create crumbs and agent page, record next steps and links, Move to Bin dialog (all callers), shoot board gating and upload flow, Make video trigger and workspace tabs check out in code; the copy is generic business. Fixed: Apply on the content home was a second dark primary (now soft); Make video dialog, Ask AI dock and shot recorder kept coloured destructive and bordered controls (now Form pills, `fm-field`, soft fills, `fm-note`); storyboard drawing error colour. tsc matched the 244 baseline; the workspace render test cannot run under tsx here (React not defined, not from this change). Not checked in a browser.
- 2026-12-16 | Studio Content idea reviews and script briefs | OK, added 1 test | Nothing lost: start form (selection limit of five, provider, web research, consent, retry), apply form, status words, self-refresh while queued or running, empty states and links all match the earlier behaviour or a tracker decision. All `fm-*` classes exist; no raw colours or borders; the copy is generic. Added `review-status.test.ts` (2 pass). tsc shows no error in the unit; the 244 baseline errors remain elsewhere. The full build was skipped (no runtime code changed; Knowledge prebuild was due). Not checked in a browser.
