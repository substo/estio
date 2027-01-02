# Studio · Voice enhancement

**Product record for Estio and Substo, 2 January 2027.** The new feature has its own settings page at `/settings/ai/voice-enhancement`. The [page](../../app/%28main%29/settings/ai/voice-enhancement/page.tsx) has the unique heading **Voice enhancement**. Voice generation keeps its separate settings and existing library.

A creator can narrate a video in their own voice. Studio keeps the source take and applies the selected processing without generating speech. An administrator sets the default for new recordings at the Location.

## Workflow

1. Open **Studio → Content**. Open a saved script. Select **Shoot**.
2. Select **Record voice** for a spoken line. Use **Review voice** to open a saved take.
3. Choose NVIDIA RE-USE for noise or room echo. Choose Level only for clean speech. Both run on the paired Mac.
4. Record one person or choose an audio file up to 12 MB. The local checkbox starts enhancement when recording stops. Clear it for manual control. Imported files always wait for **Enhance**.
5. Click **Enhance** for a manual preview. Selecting ElevenLabs shows its estimated cost. Only an explicit click sends a paid request.
6. Switch between **A · Original** and **B · Enhanced** at the same playback position. Select **Download enhanced audio** to keep a WAV.
7. Select **Use original** or **Use enhanced**. A preview alone cannot change the active take. The saved original is the converted 48 kHz mono PCM WAV. Keep the input file separately if its original format matters.
8. Save a take for each spoken line. Select **Make video** on Shoot. Check the selected recordings and start the edit. Review the exported mix and captions.

Each line accepts 0.5 to 60 seconds. A video can use up to 200 takes. With a complete set, Shoot selects recorded narration when the dialog opens. The creator can clear it. A changed line, speaker or position needs a matching take. Selection belongs to the uploader. Authorized workspace members can access saved media. A retake changes the selection and preserves older files.

## Plan and review

The plan separated recording from generation, put restoration on the paired Mac, and limited external processing to explicit paid requests. The Astra 6.3 high review traced the selection to the exported audio. It identified the following failures.

| Risk | Implemented control |
| --- | --- |
| The normal upload flow schedules transcription. | A dedicated registration command sets the purpose before upload. Recovery and finalization preserve it. Ordinary uploads keep their transcription behavior. |
| A filename can identify the wrong recording. | The [migration](../../prisma/migrations/20270102170000_studio_voice_enhancement/migration.sql) requires an owned, completed upload on the same piece. A record lock protects version, beat, previous selection and admission checks. |
| The server drops the Mac capability or selects an older device. | Report and retain versioned recording and RE-USE capabilities. Require an active, fresh, compatible device owned by the requesting account. |
| Footage with matching speech overrides the take. | Place the takes directly on the Voice track before picture editing. Tell the editor to mute camera audio. Preserve explicit source inserts. Keep unique WAV files per job in the Mac project. |
| An editor can finish with the wrong audio. | Verify each timed excerpt against the decoded export before upload. Fail on missing audio, a wrong order or an unverified export. Disable salvage for recorded jobs. |
| A provider timeout can cause a second charge. | Reserve a unique usage ID before sending. Keep uncertain usage and prevent replay of the same attempt. Do not retry automatically. |

## Processing and funding

The [NVIDIA model card](https://huggingface.co/nvidia/NVIDIA-NemotronLabs-RE-USE) describes single-speaker restoration. Other voices, room sound and laughter can disappear. The [installer](../../scripts/studio-voice-setup.sh) pins the NVIDIA revision, checks the weights and uses the [mlx-speech 0.6.0](https://pypi.org/project/mlx-speech/0.6.0/) implementation on Apple Silicon. It creates a separate Python 3.14 environment. The [runner](../../scripts/studio-voice-enhance.py) uses 0.5-second overlapping windows to bound memory. This configuration trades throughput and long context for memory. Listen for changes to consonants and ambience.

The [Mac audio handler](../../lib/studio/companion/recorded-voice.ts) measures integrated loudness before applying gain. It caps boost at 18 dB and uses an oversampled peak limiter. The target is −16 LUFS with about 1.5 dB peak headroom before encoding. The final mix can differ. The [recording dialog](../../app/%28main%29/studio/_components/shoot/voice-recorder.tsx) previews Mac and paid results before selection. Earlier takes with deferred processing keep their existing behavior until the creator makes a new selection.

The optional [ElevenLabs Voice Isolator](https://elevenlabs.io/docs/api-reference/audio-isolation/convert) uses the connected Location key. An admin must confirm each take. The [price estimate](https://elevenlabs.io/pricing/api) uses $0.12 per minute. Provider entitlements and invoices can differ. The direct audio request records estimated usage outside the text routing budget. No text subscription is eligible for this operation. The existing editor still needs its own Mac tools and subscription. No setting permits automatic paid failover.

## Evidence and acceptance

- Tested the installed model on an Apple M1. The Metal check reported 1,293,134,360 bytes peak memory. A noisy synthetic 1.48-second speech sample took about 26 seconds on this busy Mac. This sample gives no real-time guarantee or subjective quality score.
- The sample measured −19.25 LUFS before treatment and −16.31 LUFS after processing. The AAC export measured −16.35 LUFS and −1.33 dBTP. It preserved duration and passed waveform verification.
- The installed Substo editor initially classified a short WAV as a sound effect. A second test used the new assembly code with the subscription call stubbed. Substo placed two WAVs on Voice at 0 and 1.83 seconds. It exported a 3.308-second 720p MP4 at −14.0 LUFS and −1.6 dBTP. Both takes passed verification in the decoded mix.
- The repeatable [native check](../../scripts/test-studio-voice-mac.ts) uses two different synthetic lines with pink noise. Run `node_modules/.bin/tsx scripts/test-studio-voice-mac.ts` on a configured Mac. The 2.507-second export passed with the expected references and failed with reversed references. The test removes its own media.
- 269 focused tests passed. TypeScript checked all 39 changed TypeScript files with zero diagnostics. The [browser test](../../app/%28main%29/studio/_components/shoot/voice-recorder.browser.test.ts) also passed in Chrome with a synthetic microphone at 390 and 1280 pixels. It checked keyboard focus, consent, explicit save and the upload purpose.
- The [PostgreSQL 17 test](../../scripts/test-studio-voice-enhancement.sh) passed with disposable storage. It checked upload retries, transcription separation, ownership, stale selections, incompatible devices, job conflicts and the queued payload.
- The local DearBuild source graph resolved **Voice enhancement** to the new settings route for both editions. Product confirmation requires the serving graph and an eligible [analyzed outcome](../2026-12-26-dearbuild/feature-outcomes.md). This record documents implementation. It does not assert production acceptance.

## Rollout and recovery

Use the [canonical release process](../release-workflow.md). Check Settings, Shoot and existing generated narration after migration. Update each paired Companion separately when idle. Run `bash scripts/studio-voice-setup.sh` on a compatible Mac with Python 3.14 and FFmpeg. The test Mac already has the runtime. Check for a fresh Companion 121 or later heartbeat with video assembly, recording, enhancement and RE-USE capabilities.

Verify a short recorded edit through private storage and the real editor. Listen to the result. Confirm the original remains accessible. A full production edit and a billable isolation request remain unverified. If restoration fails, keep the original and choose Level only or Original for a new take. Preserve media and the additive schema during application rollback. Older Companions cannot accept recorded jobs.

## Release and device follow-up

Release request 10 shipped revision `cffcc71619cc1ff40ce0035cd34af1373dca8ddc`. The release operator reported signed-in checks of Voice enhancement, Content and Voice generation in both editions. The migration ran once. Both health samples passed.

Both existing Mac workers shut down gracefully with zero jobs. Both reported healthy Companion 120 heartbeats after restart. The primary Substo connection reported recording and RE-USE support. Its first discovery pass deferred the editor check during memory pressure. The local Claude sign-in check passed separately. The [additional Estio connection](../2026-12-20-dearbuild/mac-connections.md) supports subscriptions and excludes video. No pairing or power setting changed.

The follow-up separates model installation from video readiness. Settings and Shoot explain memory, CPU, setup and connection limits. A take can still be saved. One eligible device must support the requested finish. The normal scheduling and provider checks remain in force. The follow-up passed 146 focused checks including Chrome, scoped type checks and a disposable PostgreSQL test of the actual device query. The database test retained the installation during pressure and excluded an expired report.

DearBuild Work showed six outcomes from the implementation report. Product confirmation requires current analysis after the active run. A signed-in production take, a live end-to-end video job and paid isolation have not been tested.

## In-project preview update

The model list uses the current account, Location, device capabilities and connected ElevenLabs key. The browser remembers the last model and local checkbox for this account and Location. The original-only default starts with local automation off. A saved paid choice never sends a recording automatically.

The [preview migration](../../prisma/migrations/20270102193000_studio_take_preview/migration.sql) adds a separate readiness check to the existing voice preview queue. It rejects subscription-only connections and incompatible workers. The Mac can process a recording without the speech generation model. The [worker](../../lib/studio/companion/take-preview.ts) receives short-lived links for one source and one create-only output. Both belong to the same piece and uploader. Private Studio storage retains the converted source and Mac previews. **Stop waiting** releases the dialog. An accepted Mac job can still finish.

The [preview route](../../app/api/studio/voices/take/route.ts) verifies the uploaded result before playback. A new selection uses the worker's original playback mode. Different source and playback IDs identify a finished WAV. This prevents a second restoration or leveling pass. A saved enhanced take retains both versions for review.

The update passed 178 focused tests and scoped TypeScript checks on 22 files. Chrome checked a synthetic microphone, A/B switching during playback, exact downloaded bytes, saved take access, preference recall, paid failure and interruption. The database test verified both preview types, ownership, stale selections, capability checks and the exact assembly selection. The Mac test used fixture transfers, real NVIDIA restoration and leveling, and a real Substo export. Both preview WAVs matched the editor inputs byte for byte. The decoded mix passed in the correct order and failed in reverse order. Live storage, the Companion 121 heartbeat and a signed-in production take still require release verification. No paid request ran.

## Substo Video on the Mac

The first native edition uses the existing **Substo Video** app and signed bundle identity. Keep older copies closed when opening a project. No second Estio build is part of this change.

1. Open a project in Substo Video. Select **Scenes** beside **Media**. Select **Record voice** under the scene. The sheet shows the script when available. It waits for a separate microphone click.
2. To start at an empty time, place the playhead and click **Record voice** above the timeline. To review a clip, select its audio and choose **Timeline → Review and enhance voice**. **Audio → Enhance voice** also starts processing if there is no saved comparison.
3. Record up to 59 seconds, or choose a file with 0.5 to 60 seconds of sound. Select **NVIDIA RE-USE** for single-speaker restoration and leveling, or **Level only**. The app remembers the last available choice. Automatic enhancement starts enabled for microphone recordings. Imports wait for **Enhance**.
4. Play and switch between **A · Original** and **B · Enhanced**. Both use the same source position before timeline effects. **Save enhanced WAV** exports B separately. **Cancel** discards the draft.
5. Choose **Use enhanced** to keep both the original and the processed audio in the project. **Use original** on a fresh recording keeps only the source. Undo restores the previous timeline. Reopen a saved comparison to switch versions without running the model again.

The [sheet](../../video-editor/Sources/TandemApp/Editor/VoiceStudioSheet.swift) uses the [local processor](../../video-editor/Sources/TandemMedia/VoiceStudioProcessing.swift). It reads the installed Companion model directly. It needs FFmpeg and no live Companion session. The native app makes no paid calls. ElevenLabs remains a web choice under the signed-in Location's billing controls. Each environment remembers its own preferences. A web assembly imports the selected narration. The native editor can compare versions it saves locally. It does not retrieve the other web take or upload local edits.

The [timeline edit](../../video-editor/Sources/TandemApp/Editor/VoiceStudioTimeline.swift) verifies the target revision, locks and overlap before applying one undoable change. It keeps linked picture timing, speed, gain and fades. It disables additional dialog processing to avoid applying cleanup twice. If a clip spans scenes, select the whole clip or split it before recording. Voice Studio leaves a failed draft open for review. A failed model run never triggers a paid request.

### Native verification on 2 January

The Astra 6.3 high review and implementation split the work into capture, local processing, timeline edits and [scene handoff](native-scenes.md). The review identified permission races, double processing, stale revisions, linked clips, paid consent and multiple installed copies as the main risks.

- An initial 39 checks passed. The full editor run discovered 1,950 tests. It skipped 55 and reported 19 assertions in 13 test cases. The voice and scene suites passed. Two CLI tests of missing projects exposed unbounded traversal at the filesystem root. The test processes were stopped. The CLI now requires a shorter parent path at each step. The handoff also uses the existing HTTP server's valid author header. Guide links, product names, the imported fixture title and the backup fixture date now match their contracts.
- The 58-case rerun included every failing test and opt-in RE-USE inference. It passed 56 cases. Two cases still fail on this Mac. The dead-air scanner reports a shorter interval than expected. The offscreen colour value field does not enter typing mode. No test threshold changed. Both cases are outside Voice Studio.
- The [sample project check](../../video-editor/tests/TandemAppTests/VoiceStudioSessionTests.swift) ran the installed RE-USE model on synthetic speech mixed with pink noise. The enhanced WAV matched the reopened B version byte for byte. The original remained distinct. The exported 720p review contained the enhanced signal. Its decoded mono samples had a normalized correlation above 0.9999 with B. This checks file selection, not perceived quality.
- Installer tests, shell syntax and signature checks passed. The staged app showed both picture and narration warnings. The installed Substo Video build opened a two-scene practice project with A/B controls, the NVIDIA model, automatic enhancement checked and WAV export. The Mac used the debug configuration from its setup script. The old Studio bundle and existing projects stayed in place. Microphone tests used a simulated recorder. No live microphone or paid service was used.

The separate public release check found web build `i9wyrstGOugwlpkBdsM-Z` on Estio and Substo at revision `f68a84de62`. That build includes the take preview. It predates the new editor-opening migration and Companion 122. The local app works independently. A public build check does not verify a paid request, a live device handoff or a signed-in recording.

### Release checks for Scenes and Companion 122

The release keeper accepted request 16 on green at `f68a84de62`. The two installed profiles still reported Companion 120 at the start of the next release. They both use the canonical checkout. Preserve both pairings. Check active leases, stop each idle process gracefully and start its existing LaunchAgent from the integrated checkout. Confirm fresh 122 heartbeats and verify the primary Mac's editor and voice capabilities. The additional connection remains subscription-only.

The two earlier editor failures are resolved in the test fixtures. An H.264 screen recording changed two tiles by three luma units on four consecutive frames despite identical source pixels. The stillness test now encodes each frame independently. The colour entry test allows SwiftUI up to one second to focus the new field. Neither change alters the editor or relaxes the assertions.

The full Swift test run on this Mac finished with 1,897 passes, 54 skips and zero failures. It used the real RE-USE model. All 109 focused Studio tests passed. The PostgreSQL 17 migration and two-Mac routing checks, installer tests and shell syntax checks also passed. No live microphone, customer project or billable request was used for these checks.
