# Studio script editor

17 December 2026. Local candidate based on `2e082c33`. The parent owns integration and shared documentation.

## Editing and Ask AI

Select text in one block and choose **Suggest edits**. For a whole block, open **Options** and choose **Suggest edits to block**. Either action saves pending edits and opens an editable request in Ask AI. Only **Send** starts generation. The existing conversation supplies the route, consent, current saved brief, script and selected span. The request asks the model for two tailored suggestions and one proposed replacement. For a selection outside the initial script excerpt it requests a nearby `read_stage` window. It does not copy script or brief text into the instruction or infer topics from keywords.

The existing selection contract accepts one patch. Ask AI shows the original and proposed text before **Replace selected text**. The editor blocks a stale focus after local edits or a newer record version. Unsaved changes block application. The existing service checks the request version, saved text, precise offsets and proposal basis. An unresolvable selection stops locally. Asking for help never reformats an imported script to make its offsets match.

The empty editor retains its textarea through the first input. Drag the handle with a mouse or touch. Use Alt+Up or Alt+Down on the handle or text field. Move buttons remain available. Undo and redo cover reordering and accepted script revisions. Undo saves against the new version.

Details has one script review field. Script shows the saved review status and marks changed text as Draft. Archive and restore have separate submit actions that also save details. **Save details** does not change archive state.

## Offline evidence

```sh
node_modules/.bin/tsx --test --test-concurrency=1 lib/studio/{content-policy,script-blocks,script-brief-edit-policy,script-edit-request,storyboard-edit,agent}.test.ts studio/tests/{brief-editor,script-edit-request}-browser.test.ts
```

All 37 tests passed. The form fixture ran in Chrome at 1280, 360 and 320 px. It checked rapid first input, mouse drag, touch events, keyboard moves, undo, redo, serialized saves, a stale brief, review submission, archiving and restoration. The workspace fixture used the actual editor, Ask AI panel and conversation at 1280 and 360 px. It checked no submission on selection, editable instructions, repeated words after an emoji, a separate preview and apply, dirty local text, a simulated conflict and autosave after undo.

Both fixtures use synthetic data, simulated server responses and blocked external traffic. No live model, database, signed-in session or physical touch device was tested. Model quality and real provider availability remain unverified. A selection must fit the current 1,800-character contract and map exactly to saved text. Full checks and deployment remain with the parent.
