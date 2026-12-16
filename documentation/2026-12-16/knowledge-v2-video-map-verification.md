# Knowledge 4.13 video reading map

## Reading and reuse

The Library Knowledge tab starts with the saved summary. The first two sentences appear when space permits. Full summary opens the original text. Coverage and stale notices use the saved summary state. Opening Knowledge leaves the Source summary generation on the Source tab.

The video map projects existing `buildKnowledgeOutline` results. Each top-level topic has a compact navigation control when there is more than one topic. Within a topic, source time or saved passage position sets the reading order. Small sections use existing topic and editorial use labels. The section title and lead point are visible before disclosure. Section details retain the findings, examples, objections, alternate wordings and attributed claims. An example can sit below a method when both share a more specific topic or the same saved use.

The map shows an ordered workflow when cited passages record an explicit sequence for a shared task. The screen does not turn a collection of method tags into steps. A saved demonstration can still be reused as one topic brief if its evidence lacks explicit step labels. The read-only and incomplete states can open the same local draft. Incomplete and stale drafts carry a source coverage note.

**Use this workflow** or **Draft a brief** opens a Form dialog. It starts with editable goal and tool fields in the prompt. The source material follows under its own heading. The user can copy the edited prompt or use the device copy command if clipboard access fails. Sharing still uses the separate destination and consent flow. The Knowledge tab keeps the existing `#knowledge` anchor.

Each number opens the saved passage beside its control. The preview preserves quote text, evidence role, source type, time range and existing YouTube links. Hover and focus show the passage. Click or tap can keep it open. Escape or Close returns focus to the citation. An outside click dismisses the preview and allows the intended control to act.

## Verification

All 19 focused tests passed. Run the same checks from the task checkout.

```sh
node_modules/.bin/tsx --test \
  lib/studio/knowledge-outline.test.ts \
  lib/studio/knowledge-curation.test.ts \
  lib/studio/source-highlights.test.ts \
  studio/tests/video-knowledge-map.test.ts \
  studio/tests/video-destination-browser.test.ts
```

- The synthetic skewed read contains 62 findings across 16 parts. It matches the 56/5/1 topic sizes, 40 leaf paths, 46 use labels and 47 featured findings. It retains all 62 points and numbered citations. The large topic has eight compact sections. Twenty-eight methods alone do not form a verified sequence.
- In the synthetic square discussion, two speakers disagree about opening hours. Each speaker also proposes a separate action. The map keeps attribution, an objection and an example. The two suggestions share the broad subject but provide neither a shared task nor an ordered sequence. The screen offers a brief and leaves the points independent.
- In the Spanish fixture, two related methods have fullwidth step markers in exact saved passages. The map keeps their order across parts. The example stays beside its method. Moving one method to another task or removing the first result removes the ordered-workflow presentation.
- The Chromium fixture uses 1280×800, 360×667 and 320×640 viewports. It uses touch input at the two phone widths. It exercises summary and topic navigation, keyboard disclosure, exact quote previews, Escape, outside dismissal, focus return, edited clipboard text and clipboard denial. It also checks read-only sharing controls, zero and single findings, live updates, request replay, partial failure, Retry, stale and previous results. It checks stopped background refresh after completion and no overflow in the tested layouts.
- The Knowledge deep link opens the saved map and preserves the anchor without requesting a summary. Switching to Source exercises the existing summary request with a local stub. Browsing, adapting and copying the map produce no extraction requests. The fixture has no authenticated server, provider or database.

The scoped strict TypeScript check passed with a 4 GiB heap. It covered the Library page, changed components, their imports and the fixture files. The initial whole-repository TypeScript run exceeded Node's default heap. The parent owns the full build and release checks.

## Interface for a future map

The Library page passes an existing `KnowledgeOutline` to `videoTakeawaysView`. That projection supplies `pointCount`, `chapters` and the existing status and retry fields. Each reader point carries the outline key, exact numbered citations, saved path and attribution. Playback links still use the saved start position. The draft uses point text and time ranges. Quote text stays accessible from the reader.

An optional cross-part map can supply a clearer goal, shared method and explicit step links if each links back to a saved finding key. Keep the saved points reachable when only some have mapped links. Keep relationships advisory when the source provides no sequence. The deterministic projection supports older saved results and results that lack a map. Reading uses the existing outline load and refresh path.
