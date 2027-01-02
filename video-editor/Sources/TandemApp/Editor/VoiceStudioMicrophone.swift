import AVFoundation
import Combine
import Foundation

@MainActor
protocol VoiceStudioRecording: AnyObject {
    var didFinish: ((Error?) -> Void)? { get set }
    func record(forDuration duration: Double) -> Bool
    func stop()
    func sample() -> (seconds: Double, decibels: Float)?
}

@MainActor
final class VoiceStudioMicrophone: ObservableObject {
    @Published private(set) var seconds = 0.0
    @Published private(set) var level = 0.0
    var onFinish: ((Result<URL, Error>) -> Void)?

    private let requestAccess: () async -> Bool
    private let makeRecorder: (URL) throws -> VoiceStudioRecording
    private var attempt: UUID?
    private var take: (recorder: VoiceStudioRecording, url: URL)?
    private var monitor: Task<Void, Never>?

    convenience init() {
        self.init(requestAccess: { await AVCaptureDevice.requestAccess(for: .audio) },
                  makeRecorder: { try MicrophoneRecorder(url: $0) })
    }

    init(requestAccess: @escaping () async -> Bool,
         makeRecorder: @escaping (URL) throws -> VoiceStudioRecording) {
        self.requestAccess = requestAccess
        self.makeRecorder = makeRecorder
    }

    /// The caller supplies a new WAV path and owns the file after success.
    func start(to url: URL) async throws {
        try Task.checkCancellation()
        guard attempt == nil else { throw RecordingError.busy }
        let id = UUID()
        attempt = id
        seconds = 0
        level = 0
        defer {
            if attempt == id && take == nil { attempt = nil }
        }

        let allowed = await requestAccess()
        // The user can close Voice Studio and start another take during the prompt.
        guard attempt == id, !Task.isCancelled else { throw CancellationError() }
        guard allowed else { throw RecordingError.permission }
        // AVAudioRecorder overwrites existing files, including earlier takes.
        try Data().write(to: url, options: .withoutOverwriting)
        do {
            let recorder = try makeRecorder(url)
            recorder.didFinish = { [weak self] error in
                guard let self, self.attempt == id else { return }
                self.finish(error)
            }
            guard recorder.record(forDuration: 59) else { throw RecordingError.input }
            take = (recorder, url)
        } catch {
            try? FileManager.default.removeItem(at: url)
            throw error
        }

        monitor = Task { [weak self] in
            var missed = 0
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
                guard let self, self.attempt == id, let take = self.take else { return }
                if let sample = take.recorder.sample() {
                    missed = 0
                    self.seconds = sample.seconds
                    self.level = min(1, max(0, 1 + Double(sample.decibels) / 60))
                } else {
                    // Interruptions may stop the recorder without a delegate callback.
                    // Give a normal automatic finish time to reach the main actor.
                    missed += 1
                    if missed >= 5 { self.finish(RecordingError.interrupted) }
                }
            }
        }
    }

    func stop() {
        finish(nil)
    }

    func cancel() {
        attempt = nil
        monitor?.cancel()
        if let take {
            take.recorder.didFinish = nil
            take.recorder.stop()
            try? FileManager.default.removeItem(at: take.url)
            self.take = nil
        }
        seconds = 0
        level = 0
    }

    private func finish(_ error: Error?) {
        guard let take else { return }
        attempt = nil
        monitor?.cancel()
        self.take = nil
        take.recorder.didFinish = nil
        take.recorder.stop()
        level = 0
        do {
            if let error { throw error }
            let file = try AVAudioFile(forReading: take.url)
            guard file.length > 0 else { throw RecordingError.empty }
            seconds = Double(file.length) / file.fileFormat.sampleRate
            onFinish?(.success(take.url))
        } catch {
            try? FileManager.default.removeItem(at: take.url)
            onFinish?(.failure(error))
        }
    }
}

private enum RecordingError: String, LocalizedError {
    case permission = "Allow Substo Video in System Settings > Privacy & Security > Microphone, then try again."
    case busy = "A microphone recording is already in progress."
    case input = "Cannot start recording. Check the input device in System Settings > Sound."
    case interrupted = "Recording was interrupted. Check your microphone and try again."
    case empty = "No audio was recorded. Try recording again."

    var errorDescription: String? { rawValue }
}

@MainActor
private final class MicrophoneRecorder: NSObject, VoiceStudioRecording, AVAudioRecorderDelegate {
    var didFinish: ((Error?) -> Void)?
    private let recorder: AVAudioRecorder

    init(url: URL) throws {
        recorder = try AVAudioRecorder(url: url, settings: [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 48_000,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false
        ])
        super.init()
        recorder.delegate = self
        recorder.isMeteringEnabled = true
    }

    func record(forDuration duration: Double) -> Bool { recorder.record(forDuration: duration) }
    func stop() { recorder.stop() }

    func sample() -> (seconds: Double, decibels: Float)? {
        guard recorder.isRecording else { return nil }
        recorder.updateMeters()
        return (recorder.currentTime, recorder.averagePower(forChannel: 0))
    }

    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in self.didFinish?(flag ? nil : RecordingError.interrupted) }
    }

    nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        Task { @MainActor in self.didFinish?(error ?? RecordingError.interrupted) }
    }
}
