# Longer voice takes in Substo Video

## What changed

Open **Scenes**, choose **Record voice**, then record or import a take. The [Voice Studio sheet](../../video-editor/Sources/TandemApp/Editor/VoiceStudioSheet.swift) shows two choices when the new voice runs past the cut. The editor waits for **Use original** or **Use enhanced** before changing the project.

- **Extend scene** keeps the take and moves later clips and markers by the extra time. It preserves the lead-in before an existing voice. At the old cut it extends stills and text. For motion video it holds the last visible frame. It never uses the rest of a trimmed video as new footage.
- **Trim to fit** leaves the cut in place. Drag **Keep** to select a section and play it before applying. The clip references the selected samples in the full recording. When using an enhanced take, the original and enhanced files retain the same source offset.

The [scene planner](../../video-editor/Sources/TandemCore/SceneEdits.swift) checks the clips after the cut as a group. A lock, a crossing clip, a transition or a link across the cut can prevent the move. Voice Studio explains the problem and keeps the draft open. A linked voice must keep its original length. Each trimmed selection needs at least 0.5 seconds of source audio. The editor does not fill a pre-existing picture gap.

The [timeline edit](../../video-editor/Sources/TandemApp/Editor/VoiceStudioTimeline.swift) uses one revision-checked batch. Undo restores the previous timing and take together. This follows the coordinator and signing rules in [the editor instructions](../../video-editor/AGENTS.md). Both DearBuild editions returned no confirmed rule for long scene takes.

## Checks

- The [regression test](../../video-editor/tests/TandemAppTests/VoiceStudioTimelineTests.swift) reproduced the overlap error before the change. A synthetic 10.9-second take now extends a 1.6-second scene by 9.3 seconds. The following picture, voice, chapter and comment move together. The saved project supplies the expected render intervals. Undo and redo restore both states.
- The [offscreen window test](../../video-editor/tests/TandemAppTests/ScenePanelTests.swift) opens Voice Studio from the scene row. Both layouts were inspected. The trim check selected seconds 1.25 through 2.25 of a three-second take. A continuous music bed stayed in place. Both WAV files retained all three seconds.
- The [scene tests](../../video-editor/tests/TandemCoreTests/SceneEditsTests.swift) check linked movement, locked tracks, crossing links, transitions and range markers.
- A separate synthetic project exported a 2.5-second H.264 review with 75 frames. The original picture ended at 1.5 seconds. Decoded frames retained the picture after the cut. Audio was silent during the lead-in and present at 2.4 seconds.
- The full Swift run passed 1,894 tests and skipped 62 with no failures. It used the CI timing exclusions and the installed RE-USE model. Shell syntax and installer tests passed.
- The signed local debug app reopened the practice project. The first scene opened Voice Studio. The project checksum stayed unchanged. Verification used synthetic audio and did not start the microphone or a paid service.
