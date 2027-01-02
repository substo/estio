import Foundation
@testable import TandemMedia
import XCTest

final class VoiceStudioProcessingTests: TempFolderTestCase {
    typealias Voice = VoiceStudioProcessing

    func testLevelVideoAudioAndKeepOriginalAndTiming() async throws {
        try XCTSkipUnless(Voice.available.contains(.level), "Requires ffmpeg.")
        let movie = file("voice clip.mov"), take = file("original.wav"), result = file("level.wav")
        try await SyntheticMedia.writeMovie(to: movie, .init(duration: 2, audio: .init(amplitude: 0.03, sampleRate: 44_100)))
        let source = try Data(contentsOf: movie)
        try await Voice.prepare(input: movie, start: 0.25, duration: 1.25, output: take)
        let original = try Data(contentsOf: take)
        XCTAssertEqual(original.count, 44 + 60_000 * 2)
        try await Voice.enhance(input: take, model: .level, output: result)
        let sound = try SyntheticMedia.readInterleaved(result)
        XCTAssertEqual(sound.sampleRate, 48_000)
        XCTAssertEqual(sound.channels, 1)
        XCTAssertEqual(sound.samples.count, 60_000)
        XCTAssertGreaterThan(sound.samples.max() ?? 0, 0.12)
        XCTAssertEqual(try Data(contentsOf: take), original)
        XCTAssertEqual(try Data(contentsOf: movie), source)
    }

    func testRefuseLongImportButAllowSelectedHalfSecond() async throws {
        try XCTSkipUnless(Voice.available.contains(.level), "Requires ffmpeg.")
        let source = file("long.wav"), result = file("selection.wav")
        try SyntheticMedia.writeAudioFile(to: source, segments: [(60, 0.1), (0.5, 0.7)], sampleRate: 16_000, channels: 1)
        do {
            try await Voice.prepare(input: source, start: 0, duration: nil, output: result)
            XCTFail("Silently trimmed the recording.")
        } catch let error as MediaError {
            XCTAssertTrue(error.localizedDescription.contains("60"))
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: result.path))
        try await Voice.prepare(input: source, start: 60, duration: 0.5, output: result)
        let sound = try SyntheticMedia.readInterleaved(result)
        XCTAssertEqual(sound.samples.count, 24_000)
        XCTAssertGreaterThan(sound.samples.max() ?? 0, 0.6)
    }

    func testRejectSilenceInvalidRangesAndOverwrites() async throws {
        try XCTSkipUnless(Voice.available.contains(.level), "Requires ffmpeg.")
        let source = file("source.wav"), result = file("take.wav")
        try SyntheticMedia.writeAudioFile(to: source, segments: [(1, 0), (1, 0.5)])
        for (start, duration) in [(0.0, 1.0), (-1, 1), (.nan, 1), (1, .infinity), (1, 0.49), (1, 61)] {
            do {
                try await Voice.prepare(input: source, start: start, duration: duration, output: result)
                XCTFail("Accepted invalid selection.")
            } catch is MediaError {}
            XCTAssertFalse(FileManager.default.fileExists(atPath: result.path))
        }
        try await Voice.prepare(input: source, start: 1, duration: nil, output: result)
        let bytes = try Data(contentsOf: result)
        do {
            try await Voice.enhance(input: result, model: .level, output: result)
            XCTFail("Overwrote the original.")
        } catch is MediaError {}
        XCTAssertEqual(try Data(contentsOf: result), bytes)
    }

    func testCancelledImportDoesNotPublish() async throws {
        let source = file("input.wav"), result = file("take.wav")
        try SyntheticMedia.writeAudioFile(to: source, segments: [(1, 0.3)])
        let work = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            try await Voice.prepare(input: source, start: 0, duration: nil, output: result)
        }
        do {
            try await work.value
            XCTFail("Published a cancelled take.")
        } catch is CancellationError {}
        XCTAssertFalse(FileManager.default.fileExists(atPath: result.path))
    }

    func testInstalledREUSEKeepsSpokenTakeLength() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["SUBSTO_TEST_REUSE"] == "1", "Opt in to local RE-USE inference.")
        XCTAssertTrue(Voice.available.contains(.restore))
        let source = file("speech.wav"), take = file("take.wav"), result = file("clean.wav")
        let spoken = try await SyntheticMedia.writeSpeech("Listen to my voice.", to: source, leadIn: 0.1)
        try XCTSkipUnless(spoken, "Requires a system voice.")
        try await Voice.prepare(input: source, start: 0, duration: nil, output: take)
        try await Voice.enhance(input: take, model: .restore, output: result)
        let original = try SyntheticMedia.readInterleaved(take)
        let enhanced = try SyntheticMedia.readInterleaved(result)
        XCTAssertEqual(enhanced.samples.count, original.samples.count)
        XCTAssertNotEqual(enhanced.samples, original.samples)
        XCTAssertGreaterThan(enhanced.samples.max() ?? 0, 0.01)
    }
}
