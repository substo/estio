import XCTest
import TandemAPI
import TandemCore
@testable import TandemApp
@testable import TandemRender

@MainActor
final class VoiceStudioTimelineTests: XCTestCase {
    private func withProject(_ body: (EditorModel, URL) async throws -> Void) async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("voice-\(UUID())", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let session = try ProjectSession.create(at: root.appendingPathComponent("Edit/Test.substo"), owner: .app)
        let model = EditorModel(session: session)
        defer { model.tearDown(); session.close() }
        let wav = root.appendingPathComponent("take.wav")
        try SoundTakes.wav(wav, seconds: 1, hz: 440)
        try await body(model, wav)
    }

    func testLinkedTrimKeepsTimingAndOnlyRendersOneVoice() async throws {
        try await withProject { model, wav in
            let camera = model.folder.root.appendingPathComponent("take.mov")
            try await SoundTakes.movie(camera, seconds: 2, hz: 220)
            let item = MediaItem(path: "take.mov", kind: .video, role: .camera, duration: t(2), hasVideo: true, hasAudio: true)
            XCTAssertNotNil(model.apply(EditBatch(label: "Take", commands: [
                .addMedia(item: item),
                .placeMedia(mediaIDs: [item.id], at: t(3), sourceStart: t(0.5), duration: t(0.5), speed: 2)
            ])))
            let video = try XCTUnwrap(model.project.videoTracks.flatMap(\.clips).first)
            let voice = try XCTUnwrap(model.project.audioTracks.flatMap(\.clips).first)
            let effects = [Effect(type: "voiceCleanup"), Effect(type: "pitchShift")]
            let audio = AudioProperties(gainDB: -4, fadeIn: t(0.1), normalizeTo: -18, voiceIsolation: 1, effects: effects)
            XCTAssertNotNil(model.apply(EditBatch(label: "Mix", commands: [
                .updateClip(clipID: voice.id, patch: .object(["audio": try .from(audio)]))
            ])))
            let before = model.project
            model.selection = [video.id]
            let target = VoiceStudioTimeline(model: model)
            XCTAssertEqual(target.source?.url, camera)
            XCTAssertEqual(target.source?.start, 0.5)
            XCTAssertEqual(target.source?.duration, 1)
            XCTAssertEqual(target.position, t(3))
            try await target.apply(url: wav, enhanced: true)
            let updated = try XCTUnwrap(model.project.clip(voice.id))
            XCTAssertEqual(model.project.videoTracks, before.videoTracks)
            XCTAssertEqual(updated.linkGroup, video.linkGroup)
            XCTAssertEqual(updated.audio?.gainDB, -4)
            XCTAssertEqual(updated.audio?.fadeIn, t(0.1))
            XCTAssertEqual(updated.audio?.voiceIsolation, 0)
            XCTAssertNil(updated.audio?.normalizeTo)
            XCTAssertEqual(updated.audio?.effects.filter(\.enabled), [effects[1]])
            let segments = RenderPlanner.plan(model.project, format: nil, assets: nil).audioSegments
            XCTAssertEqual(segments.count, 1)
            XCTAssertEqual(segments.first?.mediaID, updated.mediaID)
            XCTAssertNotEqual(updated.mediaID, item.id)
            XCTAssertEqual(segments.first?.timeline, voice.range)
            XCTAssertEqual(segments.first?.speed, 2)
            XCTAssertEqual(segments.first?.sourceStart, .zero)
            let reopened = VoiceStudioTimeline(model: model)
            XCTAssertEqual(reopened.source?.url, camera)
            XCTAssertEqual(reopened.source?.start, 0.5)
            XCTAssertEqual(reopened.applied?.start, 0)
            let media = model.project.media
            try await reopened.apply(url: camera, enhanced: false)
            let dry = VoiceStudioTimeline(model: model)
            XCTAssertFalse(dry.usingEnhanced)
            XCTAssertEqual(dry.source?.start, 0.5)
            XCTAssertEqual(dry.applied?.start, 0)
            XCTAssertEqual(model.project.clip(voice.id)?.sourceStart, t(0.5))
            try await dry.apply(url: wav, enhanced: true, reuseEnhanced: true)
            XCTAssertEqual(model.project.media, media)
            XCTAssertEqual(model.project.clip(voice.id), updated)
            model.undo()
            model.undo()
            model.undo()
            XCTAssertEqual(model.project, before)
            XCTAssertTrue(FileManager.default.fileExists(atPath: camera.path))
        }
    }

    func testSavedSceneRetainsBothFilesAndRetakeReplacesOnlyItsVoice() async throws {
        try await withProject { model, wav in
            let dry = wav.deletingLastPathComponent().appendingPathComponent("dry.wav")
            try SoundTakes.wav(dry, seconds: 1, hz: 250)
            let scene = VoiceStudioTimeline(model: model, sceneStart: t(3), sceneEnd: t(6))
            try await scene.apply(url: wav, enhanced: true, originalURL: dry)
            try await VoiceStudioTimeline(model: model, at: t(6)).apply(url: wav, enhanced: false)
            let next = try XCTUnwrap(model.project.audioTracks.first?.clips.last)
            model.selection = [next.id]
            let target = VoiceStudioTimeline(model: model, sceneStart: t(3), sceneEnd: t(6))
            XCTAssertEqual(target.position, t(3))
            let original = try XCTUnwrap(target.source?.url)
            let enhanced = try XCTUnwrap(target.applied?.url)
            XCTAssertEqual(try Data(contentsOf: original), try Data(contentsOf: dry))
            XCTAssertEqual(try Data(contentsOf: enhanced), try Data(contentsOf: wav))
            try FileManager.default.removeItem(at: dry)
            try model.session.save()
            let saved = try ProjectFile.load(from: model.fileURL).project
            XCTAssertEqual(saved.audioTracks.first?.clips.count, 2)
            XCTAssertTrue(saved.media.allSatisfy { !$0.path.hasPrefix("/") && FileManager.default.fileExists(atPath: model.folder.url(for: $0).path) })
            XCTAssertTrue(target.usingEnhanced)
            try await target.apply(url: original, enhanced: false)
            let reverted = VoiceStudioTimeline(model: model, sceneStart: t(3), sceneEnd: t(6))
            XCTAssertFalse(reverted.usingEnhanced)
            XCTAssertEqual(reverted.applied?.url, enhanced)
            try await reverted.apply(url: wav, enhanced: false, originalURL: wav)
            XCTAssertEqual(model.project.audioTracks.first?.clips.map(\.start), [t(3), t(6)])
            XCTAssertEqual(model.project.clip(next.id), next)
            XCTAssertNil(VoiceStudioTimeline(model: model, sceneStart: t(3), sceneEnd: t(6)).applied)
            XCTAssertNotNil(VoiceStudioTimeline(model: model, sceneStart: t(3), sceneEnd: t(7)).issue)
        }
    }

    func testVoiceCheckLongTakeExtendsPictureAndMovesFollowingSceneInOneEdit() async throws {
        try await withProject { model, wav in
            let screen = try XCTUnwrap(model.project.track(named: "Screen"))
            let text = try XCTUnwrap(model.project.track(named: "Text"))
            let first = Clip(content: .solid(color: .black), start: .zero, duration: t(1.6))
            let line = Clip(content: .text(TextContent(text: "First")), start: .zero, duration: first.duration)
            let next = Clip(content: .solid(color: .black), start: first.end, duration: t(5))
            XCTAssertNotNil(model.apply(EditBatch(label: "Scene cuts", commands: [
                .insertClip(trackID: screen.id, clip: first), .insertClip(trackID: screen.id, clip: next),
                .insertClip(trackID: text.id, clip: line),
                .addMarker(marker: Marker(time: .zero, name: "First", kind: .chapter)),
                .addMarker(marker: Marker(time: first.end, name: "Next", kind: .chapter)),
                .addMarker(marker: Marker(time: t(2), name: "Review", kind: .comment))
            ])))
            try await VoiceStudioTimeline(model: model, at: .zero).apply(url: wav, enhanced: false)
            try await VoiceStudioTimeline(model: model, at: first.end).apply(url: wav, enhanced: false)
            let before = model.project
            let revision = model.revision
            let take = wav.deletingLastPathComponent().appendingPathComponent("long.wav")
            try SoundTakes.wav(take, seconds: 10.9, hz: 260)
            model.openVoiceStudioForScene(start: .zero, end: first.end, script: "First")
            defer { model.dismissVoiceStudio() }
            let studio = try XCTUnwrap(model.voiceStudio)
            await studio.work?.value
            studio.load(take)
            await studio.work?.value
            var saved = false
            studio.apply { saved = true }
            await studio.work?.value
            XCTAssertTrue(saved, studio.problem ?? "Take was not saved")
            guard saved else { return }
            XCTAssertEqual(model.revision, revision + 1)
            XCTAssertEqual(model.project.clip(first.id)?.end, t(10.9))
            XCTAssertEqual(model.project.clip(line.id)?.end, t(10.9))
            XCTAssertEqual(model.project.clip(next.id)?.start, t(10.9))
            XCTAssertEqual(model.project.markers.map(\.time), [.zero, t(10.9), t(11.3)])
            XCTAssertEqual(TimelineScene.scenes(in: model.project).map(\.start), [.zero, t(10.9)])
            try model.session.save()
            let savedProject = try ProjectFile.load(from: model.fileURL).project
            let audio = RenderPlanner.plan(savedProject, format: nil, assets: nil).audioSegments
            XCTAssertEqual(audio.map(\.timeline), [TimeRange(start: .zero, end: t(10.9)), TimeRange(start: t(10.9), end: t(11.9))])
            model.undo()
            XCTAssertEqual(model.project, before)
            model.redo()
            XCTAssertEqual(model.project, savedProject)
        }
    }

    func testBlockedExtensionCanTrimEnhancedTakeWithoutCuttingFilesOrMovingLaterVoice() async throws {
        try await withProject { model, wav in
            try await VoiceStudioTimeline(model: model, at: t(1)).apply(url: wav, enhanced: false)
            let music = try XCTUnwrap(model.project.track(named: "Music"))
            let item = try XCTUnwrap(model.project.media.first)
            let bed = Clip(content: .media(mediaID: item.id), start: t(0.5), duration: t(1))
            XCTAssertNotNil(model.apply(EditBatch(label: "Music", commands: [.insertClip(trackID: music.id, clip: bed)])))
            let scene = VoiceStudioTimeline(model: model, sceneStart: .zero, sceneEnd: t(1))
            let before = model.project
            let longer = wav.deletingLastPathComponent().appendingPathComponent("longer.wav")
            try SoundTakes.wav(longer, seconds: 3, hz: 260)
            let studio = VoiceStudioSession(timeline: scene, available: [.level])
            defer { studio.close() }
            studio.load(longer)
            await studio.work?.value
            XCTAssertTrue(studio.overrun?.extensionIssue?.contains("Music") == true)
            studio.apply { XCTFail("Do not split the music bed.") }
            await studio.work?.value
            XCTAssertNotNil(studio.problem)
            XCTAssertEqual(model.project, before)
            studio.enhance()
            await studio.work?.value
            XCTAssertTrue(studio.usingEnhanced, studio.problem ?? "")
            studio.trimToFit = true
            studio.trimStart = 1.25
            XCTAssertEqual(studio.previewDuration, 1)
            studio.seek(0.25)
            studio.select(false)
            XCTAssertEqual(studio.position, 0.25, accuracy: 0.01)
            studio.select(true)
            studio.apply {}
            await studio.work?.value
            XCTAssertNil(studio.problem)
            let clip = try XCTUnwrap(model.project.track(named: "Voice")?.clips.first)
            XCTAssertEqual(clip.sourceStart, t(1.25))
            XCTAssertEqual(clip.end, t(1))
            XCTAssertEqual(model.project.track(named: "Voice")?.clips.last, before.track(named: "Voice")?.clips.last)
            XCTAssertEqual(model.project.track(named: "Music"), before.track(named: "Music"))
            XCTAssertEqual(model.project.media.suffix(2).map(\.duration), [t(3), t(3)])
            let reopened = VoiceStudioTimeline(model: model, sceneStart: .zero, sceneEnd: t(1))
            XCTAssertEqual(reopened.source?.start, 1.25)
            XCTAssertEqual(reopened.applied?.start, 1.25)
            try await reopened.apply(url: wav, enhanced: false)
            XCTAssertEqual(model.project.clip(clip.id)?.sourceStart, t(1.25))
            model.undo()
            model.undo()
            XCTAssertEqual(model.project, before)
        }
    }

    func testLastSceneKeepsLeadInAndHoldsTheVisibleFrameWithoutAddingAScene() async throws {
        try await withProject { model, wav in
            let screen = try XCTUnwrap(model.project.track(named: "Screen"))
            try await SoundTakes.movie(model.folder.root.appendingPathComponent("shot.mov"), seconds: 5, hz: 220)
            let item = MediaItem(path: "shot.mov", kind: .video, role: .screen, duration: t(5), hasVideo: true)
            let shot = Clip(content: .media(mediaID: item.id), start: .zero, duration: t(1.5), sourceStart: t(2))
            XCTAssertNotNil(model.apply(EditBatch(label: "Picture", commands: [
                .addMedia(item: item), .insertClip(trackID: screen.id, clip: shot)
            ])))
            try await VoiceStudioTimeline(model: model, at: t(0.5)).apply(url: wav, enhanced: false)
            let scene = VoiceStudioTimeline(model: model, sceneStart: .zero, sceneEnd: shot.end)
            XCTAssertNil(scene.overrun(for: t(1)))
            let longer = wav.deletingLastPathComponent().appendingPathComponent("longer.wav")
            try SoundTakes.wav(longer, seconds: 2, hz: 260)
            try await scene.apply(url: longer, enhanced: true, originalURL: longer, fit: .extend)
            let hold = try XCTUnwrap(model.project.track(named: "Screen")?.clips.last)
            XCTAssertTrue(hold.freezeFrame)
            XCTAssertEqual(hold.start, shot.end)
            XCTAssertEqual(hold.sourceStart, shot.sourceEnd - model.project.settings.frameRate.frameDuration)
            XCTAssertEqual(hold.end, t(2.5))
            XCTAssertEqual(model.project.track(named: "Voice")?.clips.first?.start, t(0.5))
            XCTAssertEqual(TimelineScene.scenes(in: model.project).count, 1)
            if let folder = ProcessInfo.processInfo.environment["SUBSTO_VOICE_TEST_OUTPUT"] {
                try model.session.save()
                let output = URL(fileURLWithPath: folder).appendingPathComponent("hold")
                try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
                for path in ["shot.mov", "source", model.fileURL.lastPathComponent] {
                    try FileManager.default.copyItem(at: model.folder.root.appendingPathComponent(path),
                                                     to: output.appendingPathComponent(path))
                }
            }
        }
    }

    func testLongRetakeCannotOverlapTheNextScene() async throws {
        try await withProject { model, wav in
            try await VoiceStudioTimeline(model: model, at: t(1)).apply(url: wav, enhanced: false)
            try await VoiceStudioTimeline(model: model, at: t(2)).apply(url: wav, enhanced: false)
            let original = model.project
            let scene = VoiceStudioTimeline(model: model, sceneStart: t(1), sceneEnd: t(2))
            let longer = wav.deletingLastPathComponent().appendingPathComponent("longer.wav")
            try SoundTakes.wav(longer, seconds: 1.5, hz: 260)
            do {
                try await scene.apply(url: longer, enhanced: false, originalURL: longer)
                XCTFail("The recording overlaps the next scene.")
            } catch EditError.overlap {
                XCTAssertEqual(model.session.coordinator.project, original)
            }
        }
    }

    func testNewTakeCannotDoubleNarrationButCanPlayOverCameraSound() async throws {
        try await withProject { model, wav in
            let item = MediaItem(path: wav.path, kind: .audio, role: .camera, duration: t(1), hasAudio: true)
            let other = Clip(content: .media(mediaID: item.id), start: t(1), duration: t(1))
            XCTAssertNotNil(model.apply(EditBatch(label: "Narration", commands: [
                .addMedia(item: item),
                .addTrack(kind: .audio, name: "Narration", id: "narration"),
                .insertClip(trackID: "narration", clip: other)
            ])))
            let scene = VoiceStudioTimeline(model: model, sceneStart: t(1), sceneEnd: t(2))
            XCTAssertEqual(scene.source?.url, wav)
            XCTAssertNotNil(VoiceStudioTimeline(model: model, sceneStart: t(1), sceneEnd: t(1.5)).issue)
            XCTAssertNotNil(VoiceStudioTimeline(model: model, sceneStart: t(1.5), sceneEnd: t(2)).issue)
            let target = VoiceStudioTimeline(model: model, at: t(1))
            do {
                try await target.apply(url: wav, enhanced: false)
                XCTFail("An audible narrator is already speaking.")
            } catch EditError.overlap {
                XCTAssertEqual(model.project.media, [item])
            }
            XCTAssertNotNil(model.apply(EditBatch(label: "Camera sound", commands: [
                .updateTrack(trackID: "narration", patch: .object(["name": .string("Camera sound")]))
            ])))
            try await VoiceStudioTimeline(model: model, at: t(1)).apply(url: wav, enhanced: false)
            XCTAssertEqual(model.project.clip(other.id), other)
            XCTAssertEqual(model.project.track(named: "Voice")?.clips.count, 1)
        }
    }

    func testNewSceneRecordingCannotSpillIntoAnEmptyNextScene() async throws {
        try await withProject { model, wav in
            try await VoiceStudioTimeline(model: model, at: t(3)).apply(url: wav, enhanced: false)
            let scene = VoiceStudioTimeline(model: model, sceneStart: t(1), sceneEnd: t(1.5))
            let before = model.project
            do {
                try await scene.apply(url: wav, enhanced: false, originalURL: wav)
                XCTFail("The recording crosses a scene boundary.")
            } catch EditError.overlap {
                XCTAssertEqual(model.project, before)
            }
        }
    }

    func testStaleAndOccupiedTargetsCannotOverwriteOrAddMedia() async throws {
        try await withProject { model, wav in
            let stale = VoiceStudioTimeline(model: model)
            try await VoiceStudioTimeline(model: model, at: t(1)).apply(url: wav, enhanced: false)
            let before = model.project
            for target in [stale, VoiceStudioTimeline(model: model, at: t(1.5))] {
                do {
                    try await target.apply(url: wav, enhanced: false)
                    XCTFail("The edit must fail.")
                } catch {
                    XCTAssertEqual(model.session.coordinator.project, before)
                }
            }
            let paths = FileManager.default.enumerator(atPath: model.folder.root.path)?.allObjects as? [String]
            XCTAssertEqual(paths?.filter { $0.hasSuffix(".wav") }.count, 1)
        }
    }
}
