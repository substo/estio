import AppKit
import AVFoundation
import Combine
import TandemCore
import TandemMedia
import UniformTypeIdentifiers

/// One draft per open sheet. The only operation that changes the project is apply.
@MainActor
final class VoiceStudioSession: ObservableObject, Identifiable {
    typealias Method = VoiceStudioProcessing.Model
    enum Phase: Equatable { case idle, opening, recording, reading, enhancing, saving }

    let id = UUID()
    let timeline: VoiceStudioTimeline
    let script: String
    let microphone = VoiceStudioMicrophone()
    let available: [Method]
    private let defaults: UserDefaults
    private let scratch = FileManager.default.temporaryDirectory.appendingPathComponent("VoiceStudio-\(UUID())")
    private var player: AVAudioPlayer?
    private var previewStop: Task<Void, Never>?
    private var generation = UUID()
    private var closed = false
    private var newTake = false
    private var inputURL: URL?
    private var results: [Method: URL] = [:]
    private(set) var work: Task<Void, Never>?

    @Published private(set) var phase: Phase = .idle
    @Published private(set) var original: URL?
    @Published private(set) var enhanced: URL?
    @Published private(set) var usingEnhanced = false
    @Published private(set) var name = ""
    @Published private(set) var overrun: VoiceStudioTimeline.Overrun?
    @Published var trimToFit = false {
        didSet {
            problem = nil
            resetPreview()
        }
    }
    @Published var trimStart = 0.0 { didSet { resetPreview() } }
    @Published var problem: String?
    @Published var automatic: Bool {
        didSet { defaults.set(automatic, forKey: "VoiceStudio.automatic") }
    }
    @Published var method: Method? {
        didSet {
            guard let method, available.contains(method) else { return }
            defaults.set(method.rawValue, forKey: "VoiceStudio.method")
            if let cached = results[method] {
                enhanced = cached
                select(true)
            }
        }
    }

    init(timeline: VoiceStudioTimeline, script: String = "",
         available: [Method] = VoiceStudioProcessing.available, defaults: UserDefaults = .standard) {
        self.timeline = timeline
        self.script = script
        self.defaults = defaults
        self.available = available
        self.automatic = defaults.object(forKey: "VoiceStudio.automatic") as? Bool ?? true
        let last = defaults.string(forKey: "VoiceStudio.method")
        self.method = available.first { $0.rawValue == last } ?? available.first
        microphone.onFinish = { [weak self] result in
            guard let self, !self.closed else { return }
            self.phase = .idle
            switch result {
            case .success(let url): self.load(url, recorded: true)
            case .failure(let error): self.problem = error.localizedDescription
            }
        }
    }

    private func file() -> URL { scratch.appendingPathComponent(UUID().uuidString + ".wav") }

    private func run(_ state: Phase, _ operation: @escaping @MainActor () async throws -> Void) {
        guard phase == .idle, !closed else { return }
        let current = UUID()
        generation = current
        problem = nil
        phase = state
        work = Task {
            defer { if generation == current && phase != .recording { phase = .idle } }
            do {
                try Task.checkCancellation()
                try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true,
                                                        attributes: [.posixPermissions: 0o700])
                try await operation()
            } catch {
                if generation == current && !Task.isCancelled { problem = error.localizedDescription }
            }
        }
    }

    func beginRecording() {
        guard phase == .idle else { return }
        previewStop?.cancel()
        player?.pause()
        run(.opening) { [self] in
            try await microphone.start(to: file())
            phase = .recording
        }
    }

    func load(_ input: URL, recorded: Bool = false) {
        prepare(input, name: recorded ? "New recording" : input.lastPathComponent,
                start: 0, duration: nil, auto: recorded && automatic)
    }

    func openSelection(enhanceNow: Bool) {
        guard let source = timeline.source else { return }
        prepare(source.url, name: source.name, start: source.start, duration: source.duration,
                auto: enhanceNow && timeline.applied == nil, existing: true)
    }

    private func prepare(_ input: URL, name: String, start: Double, duration: Double?, auto: Bool, existing: Bool = false) {
        previewStop?.cancel()
        player?.pause()
        run(.reading) { [self] in
            let wav = file()
            try await VoiceStudioProcessing.prepare(input: input, start: start, duration: duration, output: wav)
            try Task.checkCancellation()
            let audio = try AVAudioPlayer(contentsOf: wav)
            self.name = name
            inputURL = input
            newTake = !existing
            results.removeAll()
            original = wav
            enhanced = nil
            usingEnhanced = false
            player = audio
            overrun = existing ? nil : timeline.overrun(for: Time(seconds: audio.duration))
            trimStart = 0
            trimToFit = false
            if existing, let applied = timeline.applied {
                let ready = file()
                try await VoiceStudioProcessing.prepare(input: applied.url, start: applied.start, duration: applied.duration, output: ready)
                try Task.checkCancellation()
                enhanced = ready
                select(timeline.usingEnhanced)
            } else if auto, let method {
                phase = .enhancing
                try await process(wav, method)
            }
        }
    }

    func enhance() {
        guard let original, let method else { return }
        run(.enhancing) { [self] in try await process(original, method) }
    }

    private func process(_ input: URL, _ model: Method) async throws {
        let output = file()
        try await VoiceStudioProcessing.enhance(input: input, model: model, output: output)
        try Task.checkCancellation()
        results[model] = output
        enhanced = output
        select(true)
    }

    var hasCurrentResult: Bool { method.flatMap { results[$0] } != nil }
    var enhancedLabel: String {
        if let model = results.first(where: { $0.value == enhanced })?.key { return model.voiceTitle }
        return "Saved enhancement"
    }

    var duration: Double { player?.duration ?? 0 }
    var maxTrimStart: Double { max(0, duration - (overrun?.sourceWindow.seconds ?? duration)) }
    private var previewStart: Double { trimToFit ? trimStart : 0 }
    var previewDuration: Double { trimToFit ? (overrun?.sourceWindow.seconds ?? duration) : duration }
    var position: Double { min(previewDuration, max(0, (player?.currentTime ?? 0) - previewStart)) }
    var playing: Bool { player?.isPlaying == true }

    private func resetPreview() {
        previewStop?.cancel()
        player?.pause()
        player?.currentTime = previewStart
    }

    func seek(_ seconds: Double) {
        player?.currentTime = previewStart + max(0, min(seconds, previewDuration))
        if playing { schedulePreviewStop() }
    }

    private func schedulePreviewStop() {
        previewStop?.cancel()
        guard trimToFit else { return }
        let remaining = previewDuration - position
        previewStop = Task { [weak self] in
            try? await Task.sleep(for: .seconds(remaining))
            if !Task.isCancelled { self?.resetPreview() }
        }
    }

    func togglePlayback() {
        if playing {
            previewStop?.cancel()
            player?.pause()
        } else {
            if position >= previewDuration || (player?.currentTime ?? 0) < previewStart { resetPreview() }
            if player?.play() == true { schedulePreviewStop() }
            else { problem = "Check your Mac’s audio output." }
        }
    }

    /// Stop the old player before starting the new one. Switching never mixes A and B.
    func select(_ useEnhanced: Bool) {
        guard let url = useEnhanced ? enhanced : original else { return }
        do {
            let next = try AVAudioPlayer(contentsOf: url)
            let resume = playing
            next.currentTime = min(previewStart + position, next.duration)
            player?.stop()
            player = next
            usingEnhanced = useEnhanced
            if resume { togglePlayback() }
        } catch { problem = "Could not play this take." }
    }

    func saveEnhanced(to url: URL) throws {
        guard let enhanced else { throw EditError.invalid("Enhance a take first.") }
        if FileManager.default.fileExists(atPath: url.path) {
            let protected = [inputURL, timeline.source?.url, timeline.applied?.url].compactMap { $0 }
            guard !protected.contains(where: { FileImport.sameFile($0, url) }) else {
                throw EditError.invalid("Choose a new filename to keep the original and the saved comparison.")
            }
        }
        try Data(contentsOf: enhanced).write(to: url, options: .atomic)
    }

    func export() {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.wav]
        panel.nameFieldStringValue = "Enhanced voice.wav"
        panel.canCreateDirectories = true
        if panel.runModal() == .OK, let url = panel.url {
            do { try saveEnhanced(to: url) }
            catch { problem = error.localizedDescription }
        }
    }

    func chooseAudio() {
        player?.pause()
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.audio, .movie]
        panel.allowsMultipleSelection = false
        if panel.runModal() == .OK, let url = panel.url { load(url) }
    }

    func apply(dismiss: @escaping () -> Void) {
        guard let selected = usingEnhanced ? enhanced : original else { return }
        previewStop?.cancel()
        player?.stop()
        let fit: VoiceStudioTimeline.Fit? = overrun == nil ? nil
            : (trimToFit ? .trim(start: Time(seconds: trimStart)) : .extend)
        run(.saving) { [self] in
            try await timeline.apply(url: selected, enhanced: usingEnhanced, originalURL: newTake ? original : nil,
                                     reuseEnhanced: usingEnhanced && !newTake && results.isEmpty, fit: fit)
            dismiss()
        }
    }

    func cancelOperation() {
        generation = UUID()
        work?.cancel()
        microphone.cancel()
        phase = .idle
    }

    func close() {
        guard !closed else { return }
        closed = true
        previewStop?.cancel()
        player?.stop()
        player = nil
        cancelOperation()
        try? FileManager.default.removeItem(at: scratch)
    }
}

extension VoiceStudioProcessing.Model {
    var voiceTitle: String {
        switch self {
        case .restore: return "NVIDIA RE-USE"
        case .level: return "Level only"
        }
    }
}
