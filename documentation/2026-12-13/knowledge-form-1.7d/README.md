# Knowledge Form 1.7d screenshots

Fixture data only (no private data). The shots come from the real components (`KnowledgeHome`, `SubjectCards`, `SubjectArtwork`, `SubjectOutline`) rendered to static HTML with the real `knowledge-form.css`, then captured in Chrome at 1280 px and 390 px wide. The app shell (logo, Location name, bell, theme button) is a plain stand-in, not the real shell. Light and dark mode: `form-home-*`, `form-home-dark-*`, `form-subject-*`, `form-subject-dark-*`. First-run state: `form-empty-*`.

Keyboard behaviour was checked in Chrome with the real client component (hydrated): `/` moves focus to search, a `/` typed inside the field stays in the field, and typing filters cards and changes. The unit tests cover the same rules.

## Artwork

Drawn in code from the subject ID (`lib/studio/knowledge-artwork.ts`, `subjects/subject-artwork.tsx`). Four families: `stack`, `arches`, `pillars`, `orbit`. Example seeds: `72627b67-3bb2-4298-ba88-4ef41ca25c40` (orbit, orange and pink), `a1c3e5f7-0b1d-4a3c-9e5f-7a9b1c3d5e7f` (arches, violet and blue), `0f1e2d3c-4b5a-4968-8776-655443322110` (pillars, blue and violet).

## Remaining differences from Form

- Artwork is simpler than Form's rendered 3D images: flat gradients, no reflections or bevels. Same slab, arch, cylinder and sphere vocabulary, soft shadow, pale tinted tile.
- No view and filter icons beside search, and no "See all": there is no second layout, no filter and no cross-subject history page. An **All takeaways** link sits beside Add subject.
- Latest changes rows use one icon for applied changes (layers) and a clock for changes that wait. Form varies the icon by topic.
- Cards also show an "N updates waiting" link and an "Our business" flag when they apply. Form's cards do not have them.
- Search filters subjects and the five latest changes by text. It does not search statements.
- Add subject opens the existing dialog, which is not in Form's style (Dialog from the app's shared component).
- The 390 px home shows two cards side by side, as Form does; a card with flags and a long name uses its full height.
- App shell is the existing shell, not Form's (see the 1.7c notes).
