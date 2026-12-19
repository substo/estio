# Design system

**Decision (owner, 2026-12-15).** A project's design system is a project decision, recorded in Build. It is not a global agent rule. This project (Estio, including the Knowledge v2 work) uses **Form**. Other projects built with Build can choose Form, choose another system, or extract their own with the taste skills.

## How a project gets its design system

1. Build stores the choice on its control record (`worker.designSystem`, `lib/build/design-system.ts`). The registry there lists the known systems with their canvas, guide, tokens and specimen page.
2. Recording a choice writes one pinned product-memory note, for example: `Design system: Form (design/taste/form/index.html; guide documentation/design-system.md; tokens components/form/tokens.css). Read the canvas before UI work on this project.` Recording again replaces that note. Clearing removes it.
3. Every new Build conversation and task receives pinned product memory first, so agents get the design system for the project they are building. Agents do not get it from `AGENTS.md`, `CLAUDE.md` or `GEMINI.md`. Those files only explain how to use the taste skills.
4. Record or change the choice from **DearBuild › Design** (`/dearbuild/design`), with the owner command `{"action":"design-system","id":"form"}` on `/api/build`, or with the [reporting credential](2026-12-19-dearbuild/worker-identity.md) using `echo '{"action":"design-system","id":"form"}' | node --env-file=.env.build-external.local --import tsx scripts/build-external.ts`. `"id": null` clears it.

To add a system: extract its canvas (below), add its tokens and components, then add an entry to `designSystems` in `lib/build/design-system.ts`. The registry test checks that its files exist.

## Form at a glance

Minimal white interface, large bold titles, soft rounded light-grey surfaces, one dark primary button, blue links, 3D subject artwork, animated transitions, dark mode and system fonts. The owner chose it on 2026-12-12 from the [Form prototype](knowledge-v2-ui/form/README.md).

| Piece | Path |
| --- | --- |
| Taste canvas (values, rules, live pieces) | [`design/taste/form/index.html`](../design/taste/form/index.html) |
| Tokens: the one source of values | [`components/form/tokens.css`](../components/form/tokens.css) |
| Token names and roles (no values) | `components/form/tokens.ts` |
| Component styles | [`components/form/form.css`](../components/form/form.css) |
| Components | `components/form/` (import from `@/components/form`) |
| Tailwind names | `form-*` in `tailwind.config.ts` |
| Specimen page | `/dearbuild/design` |
| Artwork | `public/images/form/*.webp` |

## Tokens

`components/form/tokens.css` is loaded once by `app/(main)/layout.tsx`. Declaring the tokens changes no page by itself. Only Form components, `.form-scope` and `.knowledge-form` use them.

- **Colours** are declared per theme. Light is on `:root` and `.form-light`; dark is on `.dark` (next-themes) and `.form-dark`. Surfaces: `canvas`, `surface`, `soft`, `soft-hover`, `line`. Ink levels: `ink`, `body`, `muted`. Accent: `accent`, `on-accent`. Status: `removed*`, `added*`, `notice*`, `danger`. Tiles: `tile-blue`, `tile-warm` and their hovers.
- **Derived colours** (`soft-hover`, `primary-hover`, `removed-bg`, `added-bg`, `focus`) are declared again on each theme selector, because a `var()` inside a custom property resolves where it is declared.
- **Type:** system sans only, with no `@font-face` and no web-font requests. The scale runs from `--form-text-caption` (12) to `--form-text-h1` (34–48). It also has weights from 400 to 670, leading and tracking.
- **Spacing:** `--form-space-0` to `-6` (2–48 px), plus the column widths.
- **Radii:** pill 100 px, tile 28, dialog 28, block 19, field 14, chip 9, cite 7, kbd 6.
- **Elevation:** `raised`, `floating`, `toast` and `dialog` shadows, the artwork drop shadow and the scrim. Form separates parts with fills, not borders. Shadows are only for parts that float.
- **Motion:** one ease (`cubic-bezier(.22,.75,.19,1)`) with durations `instant` 0.1 s (press), `fast`, base 0.22 s (colour), `slow` 0.33 s (transforms) and `art` 0.75 s. It also defines press scale, lift, travel and stagger. Under `prefers-reduced-motion: reduce`, and inside `.form-reduce-motion`, every duration and distance is zero, so animations show their end state at once.
- **The shadcn bridge:** inside `.form-scope`, the shadcn variables (`--background`, `--primary`, `--radius`…) take Form values from the `*-hsl` triplets. Existing `components/ui` parts then follow Form without a fork. `components/form/tokens.test.ts` checks the triplets against their hex values, checks that both themes declare the same tokens and checks contrast.

## Components

All come from `@/components/form`. Each one shows hover, active, focus-visible and disabled states, plus loading where it applies. `forceState` exists only for specimens.

| Component | Use |
| --- | --- |
| `FormScope` | Wraps a page. Applies Form and the shadcn bridge. Can pin `theme` and `reduceMotion`. `frame` makes it a container-query frame. |
| `FormButton`, `FormButtonLink`, `Kbd` | `primary` (one per view), `secondary`, `surface`, `ghost` and `link` variants. Sizes `md`, `sm`, `icon` and `icon-sm`. Supports `loading` and a `shortcut` hint. |
| `SearchField` | Pill search with the `/` hint. `slashShortcut` focuses it on `/` unless the user is typing or a dialog is open. |
| `Chip`, `ChipGroup` | Filters (`selected` sets aria-pressed) or navigation (`current`). |
| `SegmentedControl` | Radio group with one tab stop. Arrows, Home and End move the selection. |
| `SubjectCard`, `SubjectArtwork` | Pale tile with a 3D artwork that drifts on hover. |
| `ListRow`, `ListRowButton` | Symbol, title, context, time and chevron. |
| `Citation` | Number marker whose accessible name names the source. |
| `StatementBlock`, `OutlineRail` | Subject page pieces. |
| `ReviewBar`, `Diff`/`DiffBlock`, `EvidenceCard` | In-place review. Before and After carry text labels, not only colour. |
| `NotificationItem` | Bell list item, with or without the unread mark. |
| `FormDialog` | The app's Radix Dialog. It keeps the scope's theme when portaled and becomes a bottom sheet on phones. |
| `FormToastRegion`, `useFormToast` | Polite live region and a single action (Undo). Hovering or focusing holds the toast. |
| `EmptyState` | A genuinely empty collection with one action. |

Keyboard rules are pure functions in `components/form/keyboard.ts`: `isSlashShortcut`, `nextSegmentIndex` and `reviewKeyAction` (← or `[` prev, → or `]` next, K, E, S, Escape). They are unit-tested.

Layouts (`fm-page`, `fm-subject`, `fm-cards`, `fm-list`) use container queries on `.fm-frame`, so a screen adapts to its container as well as to the viewport.

Artwork is stored as optimised static WebP files (560 px, about 30–40 KB each) in `public/images/form/`, a path the middleware skips. Register a new file in `formArtwork`. Never inline artwork as base64. Knowledge subjects keep their generated SVG artwork (`lib/studio/knowledge-artwork.ts`).

## The Design page

**DearBuild › Design** (`/dearbuild/design`) is for platform admins and is linked from the DearBuild header. It shows the project's recorded system and has these sections:

- principles (the numbered rules)
- colours with names and live light and dark values
- typography, spacing and radii, and elevation
- motion, with live demos: subject transition, card hover and press, review Next and Prev, and list item enter
- every component in every state
- the Knowledge home, subject page and in-place review screens in phone (390), tablet (820) and desktop (1280) frames, built from real components with fictional data

It has a page theme switch (System, Light or Dark) and a reduced-motion toggle. Values are read from the browser, so the page always shows what `tokens.css` declares.

## Migrating a page to Form

1. Wrap the page in `<FormScope>` (add `frame` when its layout should respond to its own width).
2. Replace page chrome with Form parts: a title with `fm-title`, a compact primary action with `FormButton`, search with `SearchField`, and lists with `ListRow`. Keep the [UI design principles](ui-design-principles.md): content first, with secondary creation behind compact actions.
3. Use `form-*` Tailwind names or `var(--form-*)` for anything custom. Never use raw hex values. Shadcn parts inside the scope already follow Form.
4. Check populated, empty, phone and desktop layouts, light and dark themes, keyboard focus and reduced motion. Then compare the page with the canvas rules.
5. Migrate one page, get the owner's comments, then change the system (tokens or components) rather than the page. Then roll out.

Knowledge (`.knowledge-form`, `app/(main)/studio/(tenant)/knowledge/knowledge-form.css`) was the first Form surface. It now reads these shared tokens and declares none of its own.

## Taste skill workflow

The taste skills are vendored from [ibelick/skills](https://github.com/ibelick/skills) (MIT) in `.agents/skills/` ([notes](../.agents/skills/TASTE-SKILLS.md)). Codex and Gemini CLI read them there. Claude Code reads them through symlinks in `.claude/skills/`.

1. **Extract.** `extract-taste` turns a source (site, image, video, app or code) into `design/taste/<slug>/index.html`. The canvas has 4–12 named values, 3–6 numbered rules and 6–14 live pieces: palette, fonts, type scale, signature and application. Check it with `node .agents/skills/extract-taste/measure.mjs check design/taste/<slug>/index.html <tmp>`. A copied `source.*` stays out of Git.
2. **Build one page** from the canvas values and rules.
3. **Comment.** Open the canvas through `node .agents/skills/refine-taste/session.mjs serve design/taste` and comment on pieces.
4. **Refine the system.** `refine-taste` makes v2, v3… of the canvas from the comments. Carry agreed changes into the tokens and components, not into single pages.
5. **Roll out** page by page, and record the project's choice in Build (above).

The Form canvas was extracted from the committed prototype (`documentation/knowledge-v2-ui/form/index.html`). Its values were read from the prototype's CSS, and the checker reports no problems.
