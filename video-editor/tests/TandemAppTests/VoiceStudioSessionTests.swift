import AVFoundation
import XCTest
import TandemAPI
@testable import TandemApp
@testable import TandemCore
@testable import TandemMedia

@MainActor
final class VoiceStudioSessionTests: XCTestCase {
    func testSettingsOnlyRememberAvailableLocalModelsAndAnExplicitOptOut() throws {
        let suite = UUID().uuidString
        let preferences = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { preferences.removePersistentDomain(forName: suite) }
        let editor = try EditorHarness()
        defer { editor.close() }
        func session(_ models: [VoiceStudioProcessing.Model]) -> VoiceStudioSession {
            VoiceStudioSession(timeline: VoiceStudioTimeline(model: editor.model, at: .zero),
                               available: models, defaults: preferences)
        }
        let first = session([.restore, .level])
        XCTAssertTrue(first.automatic)
        XCTAssertEqual(first.method, .restore)
        first.method = .level
        first.automatic = false
        XCTAssertEqual(session([.restore, .level]).method, .level)
        XCTAssertFalse(session([.restore, .level]).automatic)
        XCTAssertEqual(session([.restore]).method, .restore)
        XCTAssertNil(session([]).method)
        first.close()
    }

    func testRecordedTakeUsesTheRememberedMethodOnlyAfterRecordingAndCanBeReopened() async throws {
        guard VoiceStudioProcessing.available.contains(.level) else { throw XCTSkip("FFmpeg not installed") }
        let editor = try EditorHarness()
        defer { editor.close() }
        let model = editor.model
        let suite = UUID().uuidString
        let preferences = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { preferences.removePersistentDomain(forName: suite) }
        let session = VoiceStudioSession(timeline: VoiceStudioTimeline(model: model, at: t(60)),
                                         script: "The harbour is quiet today.", available: [.level], defaults: preferences)
        let source = editor.folder.appendingPathComponent("example.wav")
        try SoundTakes.wav(source, seconds: 1.5, hz: 440)
        let revision = model.revision
        model.voiceStudio = session
        editor.settle()
        session.load(source, recorded: true)
        await session.work?.value
        editor.settle()
        if let folder = ProcessInfo.processInfo.environment["SUBSTO_VOICE_TEST_OUTPUT"] {
            try WindowSnapshot.write(XCTUnwrap(editor.window.attachedSheet), to: URL(fileURLWithPath: folder).appendingPathComponent("comparison.png"))
        }
        let expected = try Data(contentsOf: XCTUnwrap(session.enhanced, session.problem ?? ""))
        XCTAssertTrue(session.usingEnhanced)
        XCTAssertEqual(model.revision, revision)
        session.apply { model.dismissVoiceStudio() }
        await session.work?.value
        XCTAssertNil(model.voiceStudio, session.problem ?? "")
        XCTAssertEqual(model.revision, revision + 1)
        let reopened = VoiceStudioSession(timeline: VoiceStudioTimeline(model: model))
        defer { reopened.close() }
        reopened.openSelection(enhanceNow: false)
        await reopened.work?.value
        XCTAssertTrue(reopened.usingEnhanced)
        XCTAssertNotNil(reopened.original)
        XCTAssertThrowsError(try reopened.saveEnhanced(to: XCTUnwrap(reopened.timeline.source?.url)))
        XCTAssertThrowsError(try reopened.saveEnhanced(to: XCTUnwrap(reopened.timeline.applied?.url)))
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(reopened.enhanced)), expected)
        model.undo()
        XCTAssertEqual(model.project.track(named: "Voice")?.clips.count, 1)
    }

    func testImportCompareSwitchAndCancelPreserveTheProject() async throws {
        guard VoiceStudioProcessing.available.contains(.level) else { throw XCTSkip("FFmpeg not installed") }
        let editor = try EditorHarness()
        defer { editor.close() }
        let revision = editor.model.revision
        let session = VoiceStudioSession(timeline: VoiceStudioTimeline(model: editor.model, at: .zero), available: [.level])
        let source = editor.folder.appendingPathComponent("noise.wav")
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 48_000)!
        buffer.frameLength = 48_000
        for index in 0..<48000 { buffer.floatChannelData![0][index] = sin(Float(index) / 30) * 0.1 }
        try AVAudioFile(forWriting: source, settings: format.settings).write(from: buffer)
        session.load(source)
        await session.work?.value
        XCTAssertNotNil(session.original, session.problem ?? "")
        XCTAssertNil(session.enhanced, "an import must wait for an explicit click")
        session.enhance()
        await session.work?.value
        let output = try XCTUnwrap(session.enhanced, session.problem ?? "")
        XCTAssertTrue(session.usingEnhanced)
        session.seek(0.35)
        session.select(false)
        XCTAssertEqual(session.position, 0.35, accuracy: 0.01)
        XCTAssertFalse(session.usingEnhanced)
        session.select(true)
        XCTAssertEqual(session.position, 0.35, accuracy: 0.01)
        let originalBytes = try Data(contentsOf: source)
        XCTAssertThrowsError(try session.saveEnhanced(to: source))
        XCTAssertEqual(try Data(contentsOf: source), originalBytes)
        let exported = editor.folder.appendingPathComponent("saved.wav")
        try session.saveEnhanced(to: exported)
        XCTAssertEqual(try Data(contentsOf: output), try Data(contentsOf: exported))
        session.load(editor.folder.appendingPathComponent("missing.wav"))
        await session.work?.value
        XCTAssertNotNil(session.problem)
        XCTAssertEqual(session.enhanced, output)
        session.close()
        XCTAssertFalse(FileManager.default.fileExists(atPath: output.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: source.path))
        XCTAssertEqual(editor.model.revision, revision)
    }

    /// Use a disposable copy of a one-scene spoken project to test the installed
    /// model through the same selection, save and reopen path as the editor.
    func testInstalledModelInSampleProject() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let sample = env["SUBSTO_VOICE_TEST_FIXTURE"], env["SUBSTO_TEST_REUSE"] == "1" else {
            throw XCTSkip("Set SUBSTO_VOICE_TEST_FIXTURE to a self-contained synthetic project and enable local RE-USE.")
        }
        let source = URL(fileURLWithPath: sample)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("VoiceCheck-\(UUID())")
        let copy = folder.appendingPathComponent(source.lastPathComponent)
        defer { try? FileManager.default.removeItem(at: folder) }
        let project = try ProjectFile.load(from: source).project
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        try FileManager.default.copyItem(at: source, to: copy)
        for item in project.media {
            let url = source.deletingLastPathComponent().appendingPathComponent(item.path)
            guard item.path == url.lastPathComponent, !item.path.hasPrefix(".") else {
                throw XCTSkip("Use flat, self-contained sample media.")
            }
            try FileManager.default.copyItem(at: url, to: folder.appendingPathComponent(item.path))
        }
        let edit = try ProjectSession.open(copy, owner: .app)
        let model = EditorModel(session: edit)
        defer { _ = edit.close() }
        let scene = try XCTUnwrap(TimelineScene.scenes(in: model.project).first)
        model.selection = [try XCTUnwrap(scene.voiceID)]
        let before = model.revision
        let studio = VoiceStudioSession(timeline: VoiceStudioTimeline(model: model), available: [.restore])
        defer { studio.close() }
        studio.openSelection(enhanceNow: true)
        await studio.work?.value
        let bytes = try Data(contentsOf: XCTUnwrap(studio.enhanced, studio.problem ?? ""))
        XCTAssertTrue(studio.usingEnhanced)
        XCTAssertEqual(model.revision, before)
        studio.apply {}
        await studio.work?.value
        XCTAssertEqual(model.revision, before + 1, studio.problem ?? "")
        try edit.save()
        model.tearDown()
        XCTAssertNil(edit.close())

        let reopened = try ProjectSession.open(copy, owner: .app)
        let review = EditorModel(session: reopened)
        defer { review.tearDown(); _ = reopened.close() }
        review.openVoiceStudioForScene(start: scene.start, end: scene.end, script: scene.script)
        let saved = try XCTUnwrap(review.voiceStudio)
        await saved.work?.value
        XCTAssertTrue(saved.usingEnhanced)
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(saved.enhanced)), bytes)
        XCTAssertNotEqual(try Data(contentsOf: XCTUnwrap(saved.original)), bytes)
        if let output = env["SUBSTO_VOICE_TEST_OUTPUT"] {
            let destination = URL(fileURLWithPath: output).appendingPathComponent("Voice comparison")
            try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: false)
            for url in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil,
                                                                    options: .skipsHiddenFiles) {
                try FileManager.default.copyItem(at: url, to: destination.appendingPathComponent(url.lastPathComponent))
            }
        }
    }
}
