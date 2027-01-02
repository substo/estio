import AVFoundation
import XCTest
@testable import TandemApp

@MainActor
final class VoiceStudioMicrophoneTests: XCTestCase {
    private final class Recorder: VoiceStudioRecording {
        var didFinish: ((Error?) -> Void)?
        var limit: Double?
        var stops = 0
        var canStart = true

        func record(forDuration duration: Double) -> Bool {
            limit = duration
            return canStart
        }

        func stop() { stops += 1 }
        func sample() -> (seconds: Double, decibels: Float)? { (3, -20) }
    }

    private func destination() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("voice-studio-\(UUID()).wav")
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    func testClosingDuringPermissionRequestPreventsRecordingAfterGrant() async throws {
        let url = destination()
        var closeWindow: (() -> Void)?
        let microphone = VoiceStudioMicrophone(requestAccess: {
            await Task.yield()
            closeWindow?()
            return true
        }, makeRecorder: { _ in
            XCTFail("The window closed before permission was granted")
            return Recorder()
        })
        microphone.onFinish = { _ in XCTFail("Cancelled permission request published a take") }
        closeWindow = { [weak microphone] in microphone?.cancel() }
        do {
            try await microphone.start(to: url)
            XCTFail("Expected cancellation")
        } catch is CancellationError {}
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
    }

    func testDenialAndFailedStartPermitRetryWithoutOverwritingAudio() async throws {
        let url = destination()
        let recorder = Recorder()
        recorder.canStart = false
        var permitted = false
        var requests = 0
        let microphone = VoiceStudioMicrophone(requestAccess: { requests += 1; return permitted },
                                              makeRecorder: { _ in recorder })
        XCTAssertEqual(requests, 0)
        do {
            try await microphone.start(to: url)
            XCTFail("Permission denied")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("Microphone"))
        }
        XCTAssertNil(recorder.limit)
        permitted = true
        do {
            try await microphone.start(to: url)
            XCTFail("No input device")
        } catch {}
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
        recorder.canStart = true
        let original = Data([1, 2, 3])
        try original.write(to: url)
        do {
            try await microphone.start(to: url)
            XCTFail("Existing audio must survive")
        } catch {}
        XCTAssertEqual(try Data(contentsOf: url), original)
        try await microphone.start(to: destination())
        microphone.cancel()
    }

    func testCancelledTakeCannotFinishIntoNextRecording() async throws {
        let first = destination(), second = destination()
        let recorder = Recorder()
        let microphone = VoiceStudioMicrophone(requestAccess: { true }, makeRecorder: { _ in recorder })
        var results: [Result<URL, Error>] = []
        microphone.onFinish = { results.append($0) }
        try await microphone.start(to: first)
        let lateFinish = try XCTUnwrap(recorder.didFinish)
        microphone.cancel()
        XCTAssertEqual(recorder.stops, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: first.path))

        try await microphone.start(to: second)
        lateFinish(nil)
        XCTAssertTrue(results.isEmpty)
        let fail = try XCTUnwrap(recorder.didFinish)
        fail(CocoaError(.fileWriteOutOfSpace))
        fail(nil)
        XCTAssertEqual(results.count, 1)
        XCTAssertThrowsError(try results.first?.get())
        XCTAssertFalse(FileManager.default.fileExists(atPath: second.path))
    }

    func testManualStopAndAutomaticLimitEachPublishOneReadableTake() async throws {
        for automatic in [false, true] {
            let url = destination()
            let recorder = Recorder()
            let microphone = VoiceStudioMicrophone(requestAccess: { true }, makeRecorder: { _ in recorder })
            var results: [Result<URL, Error>] = []
            microphone.onFinish = { results.append($0) }
            try await microphone.start(to: url)
            XCTAssertEqual(recorder.limit, 59)
            let finish = try XCTUnwrap(recorder.didFinish)
            try SoundTakes.wav(url, seconds: 0.01, hz: 500)
            if !automatic { microphone.stop() }
            finish(nil)
            microphone.cancel()
            XCTAssertEqual(results.count, 1)
            XCTAssertEqual(try results.first?.get(), url)
            XCTAssertEqual(try AVAudioFile(forReading: url).length, 480)
        }
    }
}
