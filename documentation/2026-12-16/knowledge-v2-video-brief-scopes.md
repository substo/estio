# Video brief scopes

The existing map action opens the brief dialog. For a topic with several map sections, the dialog offers three scopes.

- **Topic outline (partial)** uses the existing section headings, times and short saved lead points. On YouTube sources, the copied prompt includes links to the lead passages. An overlong lead is omitted as a whole to avoid cutting away a qualification.
- **Focus on a section** includes every saved point in that section, with the original wording, claim warnings, examples, caveats and times. It keeps original step numbers where the map has evidence of a shared, ordered method.
- **All saved points** includes every section in the selected topic. Topics with one section and topics with an explicit workflow open with their full detail.

The form shares the goal and constraints across scopes. Each scope keeps its own edits while the dialog is open, including cleared text. Copy includes the shared fields and the active scope. If clipboard access fails, the dialog selects the complete prompt for manual copy.

On the synthetic 62-point fixture, the largest topic has 56 points in eight sections. The copied topic outline is about 1,800 characters. Its first section is about 900 characters, and its full prompt is about 3,600 characters. These counts include the default goal and constraints. The fixture uses short placeholder findings, so its counts differ from the earlier saved recording check.

The outline inherits the section boundaries and leads of the current map. It samples those leads and does not infer a conclusion or an order. Use a section or the full topic to include additional positions and caveats. The draft uses the saved state from the time the dialog opened. Closing it ends the local editing session.

## Verification

Twenty focused tests passed. The strict TypeScript check covered the Library page, the changed components, their imports and the fixtures.

```sh
node_modules/.bin/tsx --test \
  lib/studio/knowledge-outline.test.ts \
  lib/studio/knowledge-curation.test.ts \
  lib/studio/source-highlights.test.ts \
  studio/tests/video-knowledge-map.test.ts \
  studio/tests/video-destination-browser.test.ts
```

The browser fixture used 1280×800, 360×667 and 320×640 viewports. It checked the default scope, section selection, edit recovery, literal markup in saved and edited text, clipboard denial, focus return and horizontal overflow. The discussion kept competing positions and their caveats. The mixed chapter opened with the full ordered method and included both speakers’ claims. Reading, editing and copying produced no POST in the fixture. The suite used synthetic data and local stubs. Live and signed-in checks remain outside this run.
