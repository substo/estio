import XCTest
@testable import TandemCore

final class SceneEditsTests: XCTestCase {
    private func timeline() -> Project {
        var project = Fixture().project
        project.videoTracks = [Track(kind: .video, name: "Camera", clips: [
            Clip(id: "a", content: .media(mediaID: "med_camera"), start: .zero, duration: t(2),
                 sourceStart: t(4), linkGroup: "one", video: VideoProperties(), tags: ["intro"]),
            Clip(id: "b", content: .media(mediaID: "med_screen"), start: t(2), duration: t(3), linkGroup: "two")
        ])]
        project.audioTracks[0].clips = [
            Clip(id: "va", content: .media(mediaID: "med_camera"), start: .zero, duration: t(2),
                 sourceStart: t(4), linkGroup: "one", audio: AudioProperties(gainDB: -4)),
            Clip(id: "vb", content: .media(mediaID: "med_camera"), start: t(2), duration: t(3), linkGroup: "two")
        ]
        project.markers = [
            Marker(id: "ma", time: .zero, duration: t(2), name: "First", kind: .chapter, note: "Opening line"),
            Marker(id: "ca", time: t(1), name: "Keep", kind: .comment),
            Marker(id: "mb", time: t(2), duration: t(3), name: "Second", kind: .chapter),
            Marker(id: "cb", time: t(2.5), name: "Check", kind: .comment)
        ]
        return project
    }

    private func edited(_ project: Project, _ action: SceneEdits.Action, index: Int = 0) throws -> Project {
        let coordinator = ProjectCoordinator(project: project, revision: 7)
        let scene = try XCTUnwrap(TimelineScene.scenes(in: project).dropFirst(index).first)
        let batch = try SceneEdits.batch(for: action, scene: scene, in: project, revision: coordinator.revision)
        XCTAssertEqual(batch.expectedRevision, 7)
        try coordinator.apply(batch)
        let result = coordinator.project
        assertValid(result)
        XCTAssertEqual(coordinator.revision, 8)
        XCTAssertNotNil(coordinator.undo())
        XCTAssertEqual(coordinator.project, project)
        XCTAssertNil(coordinator.undo())
        XCTAssertNotNil(coordinator.redo())
        XCTAssertEqual(coordinator.project, result)
        return result
    }

    func testAdjacentSwapMovesBothTracksAndMarkersInOneUndoStep() throws {
        var project = timeline()
        for i in project.markers.indices where project.markers[i].kind == .chapter {
            project.markers[i].kind = .section
        }
        let moved = try edited(project, .later)
        XCTAssertEqual(moved.videoTracks[0].clips.map(\.id), ["b", "a"])
        XCTAssertEqual(moved.audioTracks[0].clips.map(\.id), ["vb", "va"])
        XCTAssertEqual(moved.clip("va")?.start, t(3))
        XCTAssertEqual(moved.clip("a")?.sourceStart, t(4))
        XCTAssertEqual(moved.markers.map(\.id), ["mb", "cb", "ma", "ca"])
        XCTAssertEqual(moved.markers.map(\.time), [t(0), t(0.5), t(3), t(4)])
        XCTAssertEqual(TimelineScene.scenes(in: moved).map(\.pictureID), ["b", "a"])
        XCTAssertEqual(try edited(moved, .earlier, index: 1), project)
    }

    func testDropAcrossTwoRowsMovesOnceAndNeverSkipsALock() throws {
        var project = timeline()
        let third = Clip(id: "c", content: .media(mediaID: "med_screen"), start: t(5), duration: t(4))
        project.videoTracks[0].clips.append(third)
        project.markers.append(Marker(id: "mc", time: t(5), name: "Third", kind: .chapter))
        let moved = try edited(project, .move(to: 2))
        XCTAssertEqual(moved.videoTracks[0].clips.map(\.id), ["b", "c", "a"])
        XCTAssertEqual(moved.clip("va")?.start, t(7))
        XCTAssertEqual(moved.comments.map(\.time), [t(0.5), t(8)])
        XCTAssertEqual(try edited(moved, .move(to: 0), index: 2), project)
        project.audioTracks[0].locked = true
        let last = try XCTUnwrap(TimelineScene.scenes(in: project).last)
        XCTAssertThrowsError(try SceneEdits.batch(for: .move(to: 0), scene: last, in: project, revision: 1))
        XCTAssertThrowsError(try SceneEdits.batch(for: .move(to: 3), scene: last, in: project, revision: 1))
    }

    func testDuplicateCreatesIndependentLinkedCopiesAndOnlyCopiesSceneMarkers() throws {
        let project = timeline()
        let result = try edited(project, .duplicate)
        let picture = try XCTUnwrap(result.videoTracks[0].clip(at: t(2)))
        let voice = try XCTUnwrap(result.audioTracks[0].clip(at: t(2)))
        XCTAssertFalse(project.allIDs.contains(picture.id))
        XCTAssertFalse(project.allIDs.contains(voice.id))
        XCTAssertEqual(picture.sourceStart, t(4))
        XCTAssertEqual(picture.tags, ["intro"])
        XCTAssertEqual(voice.audio?.gainDB, -4)
        XCTAssertNotNil(picture.linkGroup)
        XCTAssertNotEqual(picture.linkGroup, "one")
        XCTAssertEqual(picture.linkGroup, voice.linkGroup)
        XCTAssertEqual(result.clip("a"), project.clip("a"))
        XCTAssertEqual(result.clip("vb")?.start, t(4))
        let chapters = result.markers.filter { $0.kind == .chapter }
        XCTAssertEqual(chapters.map(\.time), [t(0), t(2), t(4)])
        let copy = try XCTUnwrap(chapters.first { $0.time == t(2) })
        XCTAssertEqual(copy.note, "Opening line")
        XCTAssertNotEqual(copy.id, "ma")
        XCTAssertEqual(result.comments.map(\.id), ["ca", "cb"])
        XCTAssertEqual(result.comments.map(\.time), [t(1), t(4.5)])
        XCTAssertEqual(TimelineScene.scenes(in: result).map(\.pictureID), ["a", picture.id, "b"])
    }

    func testDeleteClosesEntireSceneAndPreservesVoiceBeyondPictureAndComments() throws {
        var project = timeline()
        project.audioTracks[0].clips[1].duration = t(4)
        let result = try edited(project, .delete)
        XCTAssertNil(result.clip("a"))
        XCTAssertNil(result.clip("va"))
        XCTAssertEqual(result.clip("b")?.start, .zero)
        XCTAssertEqual(result.clip("vb")?.start, .zero)
        XCTAssertEqual(result.clip("vb")?.end, t(4))
        XCTAssertEqual(result.media, project.media)
        XCTAssertEqual(result.comments.map(\.id), ["ca", "cb"])
        XCTAssertEqual(result.comments.map(\.time), [t(0), t(0.5)])
        XCTAssertEqual(result.markers.filter { $0.kind == .chapter }.map(\.id), ["mb"])
        XCTAssertEqual(result.markers.first { $0.id == "mb" }?.time, .zero)
    }

    func testSimpleMarkerlessTimelineStaysMarkerless() throws {
        var project = timeline()
        project.markers = []
        let moved = try edited(project, .later)
        XCTAssertEqual(moved.videoTracks[0].clips.map(\.id), ["b", "a"])
        XCTAssertTrue(moved.markers.isEmpty)
        XCTAssertEqual(try edited(moved, .duplicate).duration, t(8))
        XCTAssertEqual(try edited(moved, .delete).duration, t(2))
    }

    func testCannotMoveAnUnrepresentedGapToTheEndOrDuplicateAnEmptyLeadIn() throws {
        var project = timeline()
        project.videoTracks[0].clips[0].duration = t(1)
        project.audioTracks[0].clips[0].duration = t(1)
        try rejected(project, .later)
        project.markers = []
        project.videoTracks[0].clips.removeFirst()
        project.audioTracks[0].clips.removeFirst()
        try rejected(project, .duplicate)
    }

    func testReplaceChangesOnlyPictureAndDoesNotPlaceNewSound() throws {
        var project = timeline()
        project.audioTracks[1].clips = [Clip(content: .media(mediaID: "med_music"), start: .zero, duration: t(5))]
        let replaced = try edited(project, .replace(mediaID: "med_broll"))
        project.videoTracks[0].clips[0].content = .media(mediaID: "med_broll")
        project.videoTracks[0].clips[0].sourceStart = .zero
        XCTAssertEqual(replaced, project)
    }

    private func rejected(_ project: Project, _ action: SceneEdits.Action, file: StaticString = #filePath, line: UInt = #line) throws {
        let coordinator = ProjectCoordinator(project: project)
        let scene = try XCTUnwrap(TimelineScene.scenes(in: project).first)
        XCTAssertThrowsError(try SceneEdits.batch(for: action, scene: scene, in: coordinator.project, revision: 0),
                             file: file, line: line) { error in
            guard case EditError.invalid(let message) = error, !message.isEmpty else {
                return XCTFail("Expected an actionable error, got \(error)", file: file, line: line)
            }
        }
        XCTAssertEqual(coordinator.project, project, file: file, line: line)
        XCTAssertNil(coordinator.undoLabel, file: file, line: line)
    }

    func testVoiceExtensionMovesLinkedSuffixAndProtectsUnsafeCuts() throws {
        var project = timeline()
        func extend(_ p: Project) throws -> [EditCommand] {
            try SceneEdits.extendScene(endingAt: t(2), by: t(1.5), in: p)
        }
        let coordinator = ProjectCoordinator(project: project)
        try coordinator.apply(EditBatch(label: "Extend scene", commands: extend(project)))
        let moved = coordinator.project
        XCTAssertEqual(moved.clip("b")?.start, t(3.5))
        XCTAssertEqual(moved.clip("vb")?.start, t(3.5))
        XCTAssertEqual(moved.clip("vb")?.linkGroup, "two")
        XCTAssertEqual(moved.markers.first?.duration, t(3.5))
        XCTAssertEqual(moved.markers.last?.time, t(4))
        XCTAssertNotNil(coordinator.undo())
        XCTAssertEqual(coordinator.project, project)
        project.audioTracks[0].locked = true
        XCTAssertThrowsError(try extend(project))
        project = timeline()
        project.videoTracks[0].transitions = [Transition(type: .dissolve, duration: t(0.5), fromClipID: "a", toClipID: "b")]
        XCTAssertThrowsError(try extend(project))
        project = timeline()
        project.audioTracks[0].clips[1].linkGroup = "one"
        XCTAssertThrowsError(try extend(project))
        project = timeline()
        project.markers[1].duration = t(2)
        XCTAssertThrowsError(try extend(project))
    }

    func testNoPartialSceneEditsAcrossTracks() throws {
        for action in [SceneEdits.Action.later, .duplicate, .delete] {
            var project = timeline()
            project.audioTracks[1].clips = [Clip(content: .media(mediaID: "med_music"), start: .zero, duration: t(5))]
            try rejected(project, action)
            project = timeline()
            project.audioTracks[0].clips = [Clip(content: .media(mediaID: "med_camera"), start: .zero, duration: t(6))]
            project.videoTracks[0].clips[0].linkGroup = nil
            project.videoTracks[0].clips[1].linkGroup = nil
            try rejected(project, action)
            project = timeline()
            project.audioTracks[0].locked = true
            try rejected(project, action)
            project = timeline()
            project.audioTracks[0].clips[1].linkGroup = "one"
            project.videoTracks[0].clips[1].linkGroup = nil
            try rejected(project, action)
            project = timeline()
            project.videoTracks[0].transitions = [Transition(type: .dissolve, duration: t(0.5), fromClipID: "a", toClipID: "b")]
            try rejected(project, action)
            project = timeline()
            project.markers.insert(Marker(time: .zero, name: "Conflict", kind: .chapter), at: 1)
            try rejected(project, action)
        }
    }

    func testReplaceRejectsAmbiguousPicturesAndUnavailableOrShortMedia() throws {
        var project = timeline()
        try rejected(project, .replace(mediaID: "missing"))
        try rejected(project, .replace(mediaID: "med_music"))
        project.media.append(MediaItem(id: "sticker", path: "star.png", kind: .image, role: .sticker))
        try rejected(project, .replace(mediaID: "sticker"))
        project.media.append(MediaItem(id: "short", path: "short.mov", kind: .video, role: .broll, duration: t(1), hasVideo: true))
        try rejected(project, .replace(mediaID: "short"))
        project.videoTracks.append(Track(kind: .video, name: "Overlay", clips: [
            Clip(content: .media(mediaID: "med_screen"), start: .zero, duration: t(2))
        ]))
        try rejected(project, .replace(mediaID: "med_broll"))
    }

    func testReplaceStillKeepsTheOriginalVoiceAndCannotRetargetAnotherScene() throws {
        var project = timeline()
        project.media.append(MediaItem(id: "photo", path: "photo.jpg", kind: .image, role: .image))
        project.videoTracks[0].clips[0].content = .solid(color: .black)
        let result = try edited(project, .replace(mediaID: "photo"))
        XCTAssertEqual(result.clip("a")?.mediaID, "photo")
        XCTAssertEqual(result.audioTracks, project.audioTracks)
        XCTAssertEqual(TimelineScene.scenes(in: result).first?.pictureID, "a")
        project.audioTracks[0].clips[1].linkGroup = "one"
        project.videoTracks[0].clips[1].linkGroup = nil
        try rejected(project, .replace(mediaID: "photo"))
    }

    func testRejectsLockedLaterTracksAndMarkersThatSpanTheCut() throws {
        var project = timeline()
        project.audioTracks[2].locked = true
        project.audioTracks[2].clips = [Clip(content: .media(mediaID: "med_broll"), start: t(3), duration: t(1))]
        try rejected(project, .delete)
        try rejected(project, .duplicate)
        project = timeline()
        project.markers[0].duration = t(3)
        try rejected(project, .later)
        try rejected(project, .delete)
        project = timeline()
        project.audioTracks[0].clips[1].linkGroup = nil
        try rejected(project, .replace(mediaID: "med_broll"))
    }

    func testStaleSceneAndConcurrentTimelineEditCannotDeleteNewContent() throws {
        let project = timeline()
        try rejected(project, .earlier)
        let coordinator = ProjectCoordinator(project: project)
        let scene = try XCTUnwrap(TimelineScene.scenes(in: project).first)
        let batch = try SceneEdits.batch(for: .delete, scene: scene, in: project, revision: 0)
        try coordinator.run("Change", .updateMarker(markerID: "ma", patch: .object(["name": .string("New")])))
        let changed = coordinator.project
        XCTAssertThrowsError(try SceneEdits.batch(for: .delete, scene: scene, in: changed, revision: 1))
        XCTAssertThrowsError(try coordinator.apply(batch)) { error in
            XCTAssertEqual(error as? EditError, .staleRevision(expected: 0, actual: 1))
        }
        XCTAssertEqual(coordinator.project, changed)
        XCTAssertEqual(coordinator.history().count, 1)
    }
}
