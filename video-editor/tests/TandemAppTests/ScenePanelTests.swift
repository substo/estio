import AppKit
import XCTest
@testable import TandemAPI
@testable import TandemApp
@testable import TandemCore

@MainActor
final class ScenePanelTests: XCTestCase {
    func testSceneDragIsPrivateToItsWindowAndRevision() {
        let drag = SceneDrag(window: UUID(), revision: 4)
        let token = drag.token(at: 2)
        XCTAssertEqual(drag.index(for: token), 2)
        XCTAssertNil(SceneDrag(window: UUID(), revision: 4).index(for: token))
        XCTAssertNil(SceneDrag(window: drag.window, revision: 5).index(for: token))
        XCTAssertNil(drag.index(for: "2"))
    }

    func testSceneRowSeeksAndOpensVoiceWithoutEditingAcrossACut() throws {
        guard NSScreen.screens.first != nil else { throw XCTSkip("no screen") }
        let editor = try EditorHarness()
        defer { editor.close() }
        let model = editor.model
        let chapter = Marker(time: t(30), name: "Beat 2", kind: .chapter, note: "The second line.")
        XCTAssertNotNil(model.apply(EditBatch(label: "Chapter", commands: [.addMarker(marker: chapter)])))
        let revision = model.revision
        let before = model.project
        editor.click(try XCTUnwrap(editor.point(ofTip: "Scenes:")))
        editor.settle()
        XCTAssertEqual(model.libraryTab, .scenes)
        editor.click(try XCTUnwrap(editor.point(ofTip: "Go to scene 2")))
        editor.settle()
        XCTAssertEqual(model.playhead, t(30))
        XCTAssertFalse(model.selection.isEmpty)
        let scene = try XCTUnwrap(TimelineScene.scenes(in: before).last)
        XCTAssertEqual(model.focusedClipID, scene.pictureID)
        model.editScene(.delete, scene: scene, revision: revision)
        XCTAssertEqual(model.project, before, "A marker does not authorize cutting a linked take or music.")
        model.playback.seek(to: .zero)
        editor.settle()
        editor.click(try XCTUnwrap(editor.point(ofTip: "Record voice for scene 2")))
        editor.settle()
        let studio = try XCTUnwrap(model.voiceStudio)
        XCTAssertEqual(studio.timeline.position, t(30))
        XCTAssertEqual(studio.script, "The second line.")
        XCTAssertEqual(studio.phase, .idle)
        model.dismissVoiceStudio()
        editor.settle()
        XCTAssertEqual(model.revision, revision)
    }

    func testRecordVoiceFromSceneRowCanKeepALongerTake() async throws {
        guard NSScreen.screens.first != nil else { throw XCTSkip("no screen") }
        let editor = try EditorHarness()
        defer { editor.close() }
        let model = editor.model
        model.undo() // Remove the fixture's linked camera and music.
        let screen = try XCTUnwrap(model.project.track(named: "Screen"))
        let shot = Clip(content: .solid(color: .black), start: .zero, duration: t(1.6))
        let next = Clip(content: .solid(color: .black), start: shot.end, duration: t(5))
        XCTAssertNotNil(model.apply(EditBatch(label: "Two scenes", commands: [
            .insertClip(trackID: screen.id, clip: shot), .insertClip(trackID: screen.id, clip: next),
            .addMarker(marker: Marker(time: .zero, name: "First", kind: .chapter, note: "The harbour is quiet today.")),
            .addMarker(marker: Marker(time: shot.end, name: "Next", kind: .chapter))
        ])))
        editor.click(try XCTUnwrap(editor.point(ofTip: "Scenes:")))
        editor.settle()
        editor.click(try XCTUnwrap(editor.point(ofTip: "Record voice for scene 1")))
        editor.settle()
        let studio = try XCTUnwrap(model.voiceStudio)
        defer { model.dismissVoiceStudio() }
        let wav = editor.folder.appendingPathComponent("long.wav")
        try SoundTakes.wav(wav, seconds: 10.9, hz: 260)
        studio.load(wav)
        await studio.work?.value
        XCTAssertEqual(studio.overrun?.extra, t(9.3))
        XCTAssertFalse(studio.trimToFit)
        XCTAssertNil(studio.overrun?.extensionIssue)
        editor.settle()
        if let folder = ProcessInfo.processInfo.environment["SUBSTO_VOICE_TEST_OUTPUT"] {
            let sheet = try XCTUnwrap(editor.window.attachedSheet)
            for trim in [false, true] {
                studio.trimToFit = trim
                editor.settle()
                let url = URL(fileURLWithPath: folder).appendingPathComponent(trim ? "trim.png" : "extend.png")
                try WindowSnapshot.write(sheet, to: url)
            }
            studio.trimToFit = false
        }
        studio.apply {}
        await studio.work?.value
        XCTAssertNil(studio.problem)
        XCTAssertEqual(model.project.clip(next.id)?.start, t(10.9))
        model.undo()
        XCTAssertEqual(model.project.clip(next.id), next)
    }

    func testChapterFromAssemblySurvivesSceneEditUndoAndReopenAlongsideFirstVersion() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let original = try ProjectSession.create(at: folder.appendingPathComponent("Video.substo"), owner: .app)
        defer { _ = original.close() }
        let url = folder.appendingPathComponent("Video v2.substo")
        let session = try ProjectSession.create(at: url, owner: .app)
        defer { _ = session.close() }
        let model = EditorModel(session: session)
        defer { model.tearDown() }
        let input = #"{"addMarker":{"marker":{"time":0,"name":"Beat 1","kind":"chapter","note":"Before."}}}"#
        let chapter = try CommandJSON.decode(JSONDecoder().decode(JSONValue.self, from: Data(input.utf8)))
        let track = try XCTUnwrap(model.project.track(named: "Camera"))
        let shot = Clip(content: .solid(color: .black), start: .zero, duration: t(3))
        XCTAssertNotNil(model.apply(EditBatch(label: "First beat", commands: [chapter, .insertClip(trackID: track.id, clip: shot)])))
        let scene = try XCTUnwrap(TimelineScene.scenes(in: model.project).first)
        let revision = model.revision
        model.editScene(.duplicate, scene: scene, revision: revision)
        XCTAssertEqual(model.playhead, t(3))
        XCTAssertEqual(model.project.duration, t(6))
        model.editScene(.delete, scene: scene, revision: revision)
        XCTAssertEqual(model.project.duration, t(6), "A stale menu must not edit a new revision.")
        model.undo()
        XCTAssertEqual(model.project.duration, t(3))
        model.redo()
        try session.save()
        XCTAssertNil(session.close())
        let reopened = try ProjectSession.open(url, owner: .app)
        defer { _ = reopened.close() }
        XCTAssertEqual(TimelineScene.scenes(in: reopened.coordinator.project).map(\.script), ["Before.", "Before."])
        XCTAssertTrue(TimelineScene.scenes(in: original.coordinator.project).isEmpty)
    }
}
