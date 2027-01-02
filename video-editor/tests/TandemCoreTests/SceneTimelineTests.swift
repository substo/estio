import XCTest
@testable import TandemCore

final class SceneTimelineTests: XCTestCase {
    private func clip(_ id: String, _ media: String, _ start: Double, _ end: Double) -> Clip {
        Clip(id: id, content: .media(mediaID: media), start: t(start), duration: t(end - start))
    }

    private func caption(_ text: String, at start: Double) -> Clip {
        Clip(content: .text(TextContent(text: text, preset: "caption")), start: t(start), duration: t(0.5))
    }

    func testChapterCoversVoiceTailAndRecomputesAfterRepair() throws {
        var project = Fixture().project
        project.markers = [Marker(time: .zero, duration: t(3), name: "Beat 1", kind: .chapter, note: "The whole line.")]
        project.videoTracks[0].clips = [clip("shot", "med_screen", 0, 3)]
        project.audioTracks[0].clips = [clip("take", "med_camera", 0, 7)]
        project.videoTracks[4].clips = [caption("Short caption", at: 1)]
        let before = project
        let scenes = TimelineScene.scenes(in: project)
        XCTAssertEqual(project, before)
        XCTAssertEqual(scenes.count, 1)
        let scene = try XCTUnwrap(scenes.first)
        XCTAssertEqual(scene.end, t(7))
        XCTAssertEqual(scene.script, "The whole line.")
        XCTAssertEqual(scene.pictureID, "shot")
        XCTAssertEqual(scene.voiceID, "take")
        XCTAssertTrue(scene.missingPicture)
        XCTAssertFalse(scene.missingAudio)

        project.videoTracks[2].clips = [clip("fill", "med_broll", 4, 7)]
        XCTAssertEqual(TimelineScene.scenes(in: project).first?.missingPicture, true)
        project.videoTracks[2].clips = [clip("fill", "med_broll", 3, 7)]
        let repaired = try XCTUnwrap(TimelineScene.scenes(in: project).first)
        XCTAssertFalse(repaired.missingPicture)
        XCTAssertEqual(repaired.id, scene.id)
    }

    func testMarkersWinOverCutsAndKeepLeadInWithoutEmptyScenes() {
        var project = Fixture().project
        project.markers = [
            Marker(time: t(6), name: "Close", kind: .section, note: "  "),
            Marker(time: t(2), name: "Section", kind: .section),
            Marker(time: t(2), name: "Beat 1", kind: .chapter, note: "Read this."),
            Marker(time: t(8), name: "End", kind: .chapter),
            Marker(time: t(9), name: "Outside", kind: .section)
        ]
        XCTAssertTrue(TimelineScene.scenes(in: project).isEmpty)
        project.videoTracks[0].clips = [clip("a", "med_screen", 0, 4), clip("b", "med_screen", 4, 8)]
        project.audioTracks[0].clips = [clip("v", "med_camera", 2.2, 5.65)]
        project.videoTracks[4].clips = [caption("Closing words", at: 6)]
        let scenes = TimelineScene.scenes(in: project)
        XCTAssertEqual(scenes.map(\.start), [.zero, t(2), t(6)])
        XCTAssertEqual(scenes.map(\.end), [t(2), t(6), t(8)])
        XCTAssertEqual(scenes.map(\.title).suffix(2), ["Beat 1", "Close"])
        XCTAssertEqual(scenes.map(\.script), ["", "Read this.", "Closing words"])
        XCTAssertEqual(scenes.map(\.missingAudio), [true, false, true])
        XCTAssertEqual(scenes.map(\.missingPicture), [false, false, false])
        XCTAssertEqual(Set(scenes.map(\.id)).count, 3)
        XCTAssertEqual(TimelineScene.scenes(in: project), scenes)
    }

    func testUnmarkedEditUsesPrimaryPicturesAndVoiceWithoutOverlayCuts() {
        var project = Fixture().project
        project.videoTracks[0].clips = [clip("a", "med_screen", 0, 4), clip("b", "med_screen", 4, 10)]
        project.videoTracks[2].clips = [clip("overlay", "med_broll", 1, 5)]
        project.videoTracks[4].clips = [
            Clip(content: .text(TextContent(text: "Speaker")), start: .zero, duration: t(1)),
            caption("First", at: 1), caption("line.", at: 2), caption("Last.", at: 7)
        ]
        project.audioTracks[0].clips = [
            clip("v1", "med_camera", 0, 3.65), clip("v2", "med_camera", 4, 6.65), clip("v3", "med_camera", 7, 10)
        ]
        project.audioTracks[1].clips = [clip("bed", "med_music", 0.5, 10)]
        project.markers = [Marker(time: t(3), name: "Fix this", kind: .comment),
                           Marker(time: t(10), name: "End", kind: .chapter)]
        let scenes = TimelineScene.scenes(in: project)
        XCTAssertEqual(scenes.map(\.start), [.zero, t(4), t(7)])
        XCTAssertEqual(scenes.map(\.pictureID), ["a", "b", "b"])
        XCTAssertEqual(scenes.map(\.voiceID), ["v1", "v2", "v3"])
        XCTAssertEqual(scenes.map(\.script), ["First line.", "", "Last."])
        XCTAssertFalse(scenes.contains { $0.missingPicture || $0.missingAudio })
    }

    func testOnlyUsableClipsCountAndMusicCannotReplaceNarration() {
        var project = Fixture().project
        project.videoTracks[0].clips = [clip("hidden", "med_screen", 0, 5)]
        project.videoTracks[0].hidden = true
        project.videoTracks[1].clips = [clip("disabled", "med_camera", 0, 5)]
        project.videoTracks[1].clips[0].enabled = false
        project.audioTracks[1].clips = [clip("bed", "med_music", 0, 5)]
        project.audioTracks[0].clips = [clip("take", "med_camera", 0, 5)]
        project.audioTracks[0].clips[0].audio = AudioProperties(muted: true)
        let scenes = TimelineScene.scenes(in: project)
        XCTAssertEqual(scenes.map(\.missingPicture), [true])
        XCTAssertEqual(scenes.map(\.missingAudio), [true])
        XCTAssertNil(scenes.first?.pictureID)
        XCTAssertNil(scenes.first?.voiceID)
        project.audioTracks[0].clips[0].audio = nil
        project.audioTracks[0].muted = true
        XCTAssertEqual(TimelineScene.scenes(in: project).first?.missingAudio, true)
        project.audioTracks[0].muted = false
        project.audioTracks[1].solo = true
        XCTAssertEqual(TimelineScene.scenes(in: project).first?.missingAudio, true)
        project.audioTracks[1].solo = false
        XCTAssertEqual(TimelineScene.scenes(in: project).first?.voiceID, "take")
    }

    func testVoiceOnlyTakesWithAutoAssignedSoundRoles() {
        var project = Fixture().project
        project.media.append(MediaItem(id: "wav", path: "take.wav", kind: .audio, role: .sfx, hasAudio: true))
        project.audioTracks[0].clips = [clip("a", "wav", 0, 2), clip("b", "wav", 2.35, 4)]
        let scenes = TimelineScene.scenes(in: project)
        XCTAssertEqual(scenes.map(\.start), [.zero, t(2.35)])
        XCTAssertEqual(scenes.map(\.voiceID), ["a", "b"])
        XCTAssertEqual(scenes.map(\.missingPicture), [true, true])
    }

    func testPauseBeforeVoiceDoesNotCreateSilentScene() {
        var project = Fixture().project
        project.videoTracks[2].clips = [clip("a", "med_broll", 0, 3), clip("b", "med_broll", 3, 6)]
        project.audioTracks[0].clips = [clip("v1", "med_camera", 0, 3), clip("v2", "med_camera", 3.35, 6)]
        project.audioTracks[1].clips = [clip("bed", "med_camera", 1, 5)]
        let scenes = TimelineScene.scenes(in: project)
        XCTAssertEqual(scenes.map(\.start), [.zero, t(3)])
        XCTAssertEqual(scenes.map(\.voiceID), ["v1", "v2"])
    }

    func testHeldLastFrameDoesNotExtendSpeechIntoNextChapter() {
        var project = Fixture().project
        project.markers = [Marker(time: t(2), name: "After", kind: .chapter)]
        project.videoTracks[1].clips = [clip("shot", "med_camera", 0, 5)]
        project.audioTracks[0].clips = [
            Clip(id: "take", content: .media(mediaID: "med_camera"), start: .zero,
                 duration: t(5), sourceStart: t(58), holdEdges: true)
        ]
        let scenes = TimelineScene.scenes(in: project)
        XCTAssertEqual(scenes.map(\.voiceID), ["take", nil])
        XCTAssertEqual(scenes.map(\.missingAudio), [false, true])
    }
}
