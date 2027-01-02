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
