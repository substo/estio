# Substo Video in Substo

This editor lives in the Estio repository at `video-editor/`, beside the Estio/Substo web apps (CRM and Studio). It stays a native macOS app built with SwiftPM; the web build and deploy ignore this folder. Studio manages ideas, evidence, scripts and source recordings. The editor owns editable video projects and exports. Keep source footage and `.substo` projects outside the repository, for example under `~/Movies/Substo/Projects/<video-name>/`; keep reusable assets in the editor's library. Both editions use one editor, Substo Video, and the same `.substo` format. Keep the current app identifier `com.substo.video`, CLI identifier `com.substo.video.cli` and designated signing requirement. A future Estio edition can share the Swift targets. Give it a separate bundle, URL scheme, signing identity, preferences and application support directory before installing it alongside Substo Video.

## First run on this Mac

Use macOS 15 or newer, FFmpeg and Xcode 26. Set `DEVELOPER_DIR` to Xcode if Command Line Tools is selected. SwiftPM's Lottie dependency has already been fetched. Xcode 26.3's Swift optimizer crashes when compiling the timeline view for release; this checkout builds the working debug app by default. The app is signed locally and installed at `~/Applications/Substo Video.app`.

From this checkout:

```bash
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer SUBSTO_CODESIGN_IDENTITY=- bash setup_mac.sh
SUBSTO_SKILL_DIRS="" bash install.sh "$PWD/.local/bin"
"$PWD/.local/bin/substo" app
```

The local launcher path avoids changing your shell setup. To use `substo` from any folder, add this checkout's `.local/bin` to your shell PATH. `setup_mac.sh` installs the app to `~/Applications/Substo Video.app`. The empty `SUBSTO_SKILL_DIRS` skips installation of the editor skill.

## Record or enhance a voice

Click **Record voice** in a scene or above the timeline. Check the script and time. Click the microphone to start. Select **Choose audio** to import a take. The sheet accepts 0.5 to 60 seconds of audio. The microphone stops at 59 seconds.

To compare an existing take, select its audio clip. Choose **Timeline → Review and enhance voice**. For one-click processing, use **Enhance voice** in the Audio inspector. Choose **NVIDIA RE-USE** for noise and echo or **Level only** for clean speech. The app remembers the last model and the automatic recording option on this Mac. Imports wait for **Enhance**.

Play the take and switch between **A · Original** and **B · Enhanced**. **Save enhanced WAV** exports a copy. **Use enhanced** keeps both versions in the project. **Cancel** leaves the timeline unchanged. The local processor needs FFmpeg. Install RE-USE through the [Companion setup](../../scripts/studio-voice-setup.sh) on Apple silicon. Paid isolation stays in the web app.

## Which app opens a project

Use `substo app "Video.substo"` to open the selected bundle. The launcher defaults to `~/Applications/Substo Video.app`. Set `SUBSTO_APP_DIR` to an isolated build when testing. The app brings forward an existing window for the same project. Different project files can stay open together.

An older `Studio.app` can have the same identifier. Finder can still associate documents with that copy. The launcher checks the bundle and running apps before opening a document or sending a signed URL. If another copy is running, save your work there. Quit that copy when you are ready. Retry the launch. The scripts do not remove either copy, move projects, change Finder associations or reset privacy permissions. The build script refuses to replace a running target. It can build an idle target while another copy runs.

## First Substo edit

Create a new folder for a YouTube long-form recording or a portrait Short. Keep camera, screen, voice, B-roll, and music files in it or its subfolders. Then use:

```bash
cd "$HOME/Movies/Substo/Projects/<video-name>"
"/Users/martingreen/Projects/Estio/video-editor/.local/bin/substo" new "<video-name>.substo"
"/Users/martingreen/Projects/Estio/video-editor/.local/bin/substo" media
"/Users/martingreen/Projects/Estio/video-editor/.local/bin/substo" app "<video-name>.substo"
```

For a Short created directly from portrait footage, use `new "<video-name>.substo" --portrait`. The defaults for a landscape project come from the original author's workflow, so check frame size, frame rate, media roles, track placement, audio levels, and camera sync before editing or exporting. In particular, do not use `--mike` on `tighten` or the built-in `decision-models` EDL recipe as Substo presets. The section card design and some short layouts also reflect his Convex videos; make or choose your own style before publishing. Substo Video's optional asset providers use Keychain and are not needed for local editing.

## From Studio to Scenes

Choose **Open in editor** on a content piece with a saved Mac project. The paired Companion looks up the file locally. Studio sends only the record ID. The success message confirms dispatch to macOS. Check the project window for any file or media problems.

Companion 122 can open a saved project with Mac processing enabled and the Substo launcher available. Assembly and agent edits still require their own tools. Older companions can open projects when assembly is ready.

Choose **Scenes** in the left panel. New assemblies with measured narration starts save the spoken lines in chapter notes. Existing chapter and section markers define scene boundaries. Without them, the editor uses picture cuts and narration starts. Caption text can supply missing lines. Opening the panel does not add markers, split clips or group tracks.

- Click a row to select its picture or voice and seek to its start. The highlight follows timeline selection and playback.
- Drag a row to its new position. Alternatively, open its menu and choose **Move earlier** or **Move later**.
- Use the row menu to duplicate or delete a scene. **Replace picture** uses an existing project photo or video. It leaves sound unchanged.
- Choose **Record voice** to review the scene in Voice Studio. Recording requires a separate action.
- If the new take runs past the cut, choose **Extend scene** or **Trim to fit** before you use it.
  - **Extend scene** keeps the full take. It holds the picture at the cut and moves later clips and markers together. The button shows the extra time. An existing gap in the picture stays visible.
  - **Trim to fit** keeps the timeline in place. Drag **Keep** to choose the part you want. Play the selection or switch between A and B. The source file stays full length. Voice Studio needs at least half a second to reopen a selection.
  - Choose **Use original** or **Use enhanced** to apply the edit. Undo once to restore the previous scene and timing.
- Check **Picture gap**, **No picture**, **No voice** and offline warnings. Voice detection uses clip metadata. It cannot detect silent samples or verify speech.

Each edit uses one undo step. Time edits stop if a locked track, crossing clip or link, transition or ambiguous boundary prevents a safe change. For example, a continuous music bed can cross a scene boundary. Use the timeline for that edit. The panel includes narration beyond the last picture and leaves the original files intact.

Local edits stay in the Mac project. Studio shows the saved export and its timeline snapshot until a new export returns through the Companion.
