# Knowledge UI target: Form

**Decision (owner, 2026-12-12):** Form is the visual and interaction reference for every Knowledge screen, from Phase 1 on. Orbit and Clear were not chosen and are not kept in the repository.

- `index.html` — self-contained clickable prototype (14 screens, mobile, light/dark, keyboard). AI and backend actions are simulated. Made by a Codex gpt-6.3-astra design task.
- `screenshots/` — 1280 px and 390 px views of home, subject page and in-place review.

## What Form is

- **Look:** minimal white interface, large bold page titles, soft rounded light-grey surfaces, one dark primary button (Ask AI, Keep), blue links, dark mode, system fonts.
- **Identity:** each subject has a 3D artwork tile on a pale tinted card; animated transitions between subjects; reduced motion respected.
- **Home:** title + compact "Add subject"; full-width search (`/` shortcut) with view and filter icons on the same row; large subject cards (title, "6 topics · 5 sources", arrow); "Latest changes" list (statement, subject · topic, time) with "See all".
- **Subject page:** breadcrumb `Knowledge / <subject>`; tabs Review · N, Sources, History, Publish, `···`; left rail outline grouped by AI sections; title, overview with blue citation numbers, artwork top right; AI category chips; "N statements" with Headlines / Bullets / Full text control; each statement shows topic label, headline, bullets (bold label — one sentence) with citation numbers, History / Full text links.
- **In-place review:** bar "Review 3 of 12" with ← Prev / Next → and close; rail highlights the affected topic; context line `<subject> / <topic> · Proposed revision`; headline and one-line reason; full-width red "– Before" and green "+ After" blocks; "Saved evidence" quote card with its position and source link; Keep (K), Edit (E), Skip (S), Discuss with AI; arrow keys move between proposals.

## Implementation rules

- Build Form inside the real app shell with the existing stack (Next.js, Tailwind, shadcn/ui). Extract its tokens (colours, radii, spacing, type scale, motion) into the app's design tokens. Do not copy the prototype CSS.
- Fonts stay self-hosted (`next/font/local`); no web-font or CDN requests.
- Store subject artworks as optimised static assets or in R2, never as base64 in components. **Open question:** how a new subject gets its artwork (generated vs chosen from a set).
- Follow `documentation/ui-design-principles.md`. Where Form conflicts with it, Form wins for Knowledge; record each conflict in `documentation/knowledge-v2-progress.md`.
- Verify populated, empty, mobile and keyboard states on the live site.
