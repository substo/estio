# Substo Video and the Studio handoff

2 January 2027 · Task checkout · Implementation and checks before integration

## What the creator can do

Choose **Open in editor** on a Studio content piece that has a saved Mac project. The job goes to the paired Mac that kept the latest successful edit. The Companion uses its own project index. The web response confirms that macOS received the request. The project window shows the actual open result.

Choose **Scenes** in the [left panel](../../video-editor/Sources/TandemApp/Media/ScenePanel.swift). Click a scene to seek. Select **Record voice** to open Voice Studio with the line and target range. The creator starts recording separately. Drag rows to reorder them or use the menu. The menu also offers duplicate, delete and picture replacement. See the [editor guide](../../video-editor/docs/SUBSTO.md) for limits.

## Decisions after independent review

- Keep one Substo Video build and one shared codebase. Keep both signing identifiers and the current designated requirement. The [launcher](../../video-editor/app-target.sh) checks the selected bundle and running copies. It stops before sending a document or signed link to an ambiguous target. Existing copies, preferences, permissions, associations and projects stay in place.
- Use measured beat starts in [assembly](../../lib/studio/video-assembly/assemble.ts). Store lines as chapter notes through the existing CLI. Keep recorded takes and chapters in one batch. Unmeasured projects get no invented markers.
- Derive [scene rows](../../video-editor/Sources/TandemCore/SceneTimeline.swift) from current tracks and chapter or section markers. Keep the full duration, including voice after picture. Missing narration uses track and clip metadata. It cannot verify audible speech. Offline checks cover the representative picture and voice files.
- Submit [scene edits](../../video-editor/Sources/TandemCore/SceneEdits.swift) to the coordinator as one revision-checked batch. Refuse ambiguous edits, including music that crosses the range being moved. Keep source files intact.
- Separate [Open readiness](../../prisma/migrations/20270102200000_studio_open_editor/migration.sql) from generation and agent editing. Companion 122 reports the launcher and local processing gate independently. Earlier companions retain the assembly-ready path. The earlier take-preview capability checks stay in place.

## Checks completed

- 74 focused TypeScript tests passed across the video assembly suites and Companion HTTP queue, video loop, video assembly and take preview. Scoped TypeScript diagnostics reported no issues in the nine changed TypeScript files.
- [Disposable PostgreSQL 17 tests](../../scripts/test-studio-voice-enhancement.sh) passed. The [Open fixture](../../studio/tests/open-editor-assertions.sql) pairs two Macs. The newer Mac lacks the project. The correct Mac can open the project without claiming older assembly or editing jobs. Repeat requests reuse the job. The fixture also covers permission withdrawal and older workers.
- The coordinated first Swift run passed 39 tests, including the three Scenes suites. An offscreen editor selected the second scene and opened Voice Studio without recording. Another check decoded the chapter payload, duplicated a scene, rejected a stale edit, undid and redid the change, then reopened the saved revision. The first project stayed open and unchanged.
- The [installer tests](../../video-editor/tests/install-tests.sh) passed with synthetic bundles and process stubs. Shell syntax checks passed. Read-only inspection confirmed that the installed copies share the identifier and designated requirement. The default target passed preflight. No installed app was started, changed or closed during these checks.

## Handoff

All 22 scene checks passed in both the full and focused Swift runs. They include multi-row movement, undo, stale drop rejection and a scene button opening Voice Studio. The isolated Mac app opened a synthetic project through the launcher. Selecting the second scene moved the playhead. The first scene opened its script and audio. The private simulator did not complete a macOS drag. The row menu also supports earlier and later moves. The [voice report](voice-enhancement.md#native-verification-on-2-january) records the app installation, export and remaining test failures.

The server-side handoff requires the new migration and Companion 122. The web release containing the earlier voice preview excludes those changes. No live web job ran for this handoff. No paid calls or real project edits ran.
