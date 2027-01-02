# Studio · Voice enhancement

**Product record for Estio and Substo, 2 January 2027.** The new feature has its own settings page at `/settings/ai/voice-enhancement`. The [page](../../app/%28main%29/settings/ai/voice-enhancement/page.tsx) has the unique heading **Voice enhancement**. Voice generation keeps its separate settings and existing library.

A creator can narrate a video in their own voice. Studio keeps the source take and applies the selected processing without generating speech. An administrator sets the default for new recordings at the Location.

## Workflow

1. Open Settings → AI → Voice enhancement. Check the paired Mac and choose the default finish.
2. Open a saved script in Studio Content. Select Shoot, then Record voice on a spoken line.
3. Record one person at a consistent microphone distance. Keep a short pause at each end. Alternatively, select a playable file up to 12 MB.
4. Listen and retake as needed. Use RE-USE for noise and room echo. Use Level only for clean speech. Choose Original to omit both steps.
5. For paid isolation, open the optional control and confirm sending this take to ElevenLabs. Compare the returned audio with the original. Select the preferred version.
6. Select Use this take. Studio stores the 48 kHz mono PCM WAV and any selected isolation in private workspace media. The saved original is the converted WAV. Keep the input file separately if its original format matters.
7. Save a take for each spoken line. Select Make video on Shoot. Check the selected recordings and start the edit. Review the exported mix and captions.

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

The [Mac audio handler](../../lib/studio/companion/recorded-voice.ts) measures integrated loudness before applying gain. It caps boost at 18 dB and uses an oversampled peak limiter. The target is −16 LUFS with about 1.5 dB peak headroom before encoding. The final mix can differ. The app previews the source and paid isolation before saving. Local processing runs during the edit. It has no separate enhanced preview.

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

Use the [canonical release process](../release-workflow.md). Check Settings, Shoot and existing generated narration after migration. Update each paired Companion separately when idle. Run `bash scripts/studio-voice-setup.sh` on a compatible Mac with Python 3.14 and FFmpeg. The test Mac already has the runtime. Check for a fresh Companion 120 or later heartbeat with video assembly ready and both recording and RE-USE capabilities.

Verify a short recorded edit through private storage and the real editor. Listen to the result. Confirm the original remains accessible. A full production edit and a billable isolation request remain unverified. If restoration fails, keep the original and choose Level only or Original for a new take. Preserve media and the additive schema during application rollback. Older Companions cannot accept recorded jobs.

## Release and device follow-up

Release request 10 shipped revision `cffcc71619cc1ff40ce0035cd34af1373dca8ddc`. The release operator reported signed-in checks of Voice enhancement, Content and Voice generation in both editions. The migration ran once. Both health samples passed.

Both existing Mac workers shut down gracefully with zero jobs. Both reported healthy Companion 120 heartbeats after restart. The primary Substo connection reported recording and RE-USE support. Its first discovery pass deferred the editor check during memory pressure. The local Claude sign-in check passed separately. The [additional Estio connection](../2026-12-20-dearbuild/mac-connections.md) supports subscriptions and excludes video. No pairing or power setting changed.

The follow-up separates model installation from video readiness. Settings and Shoot explain memory, CPU, setup and connection limits. A take can still be saved. One eligible device must support the requested finish. The normal scheduling and provider checks remain in force. The follow-up passed 146 focused checks including Chrome, scoped type checks and a disposable PostgreSQL test of the actual device query. The database test retained the installation during pressure and excluded an expired report.

DearBuild Work showed six outcomes from the implementation report. Product confirmation requires current analysis after the active run. A signed-in production take, a live end-to-end video job and paid isolation have not been tested.
