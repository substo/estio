import Darwin
import Foundation

/// Local Voice Studio takes use the same 48 kHz mono WAV contract and finishes
/// as Studio Companion. Each operation writes a new file, never the source.
public enum VoiceStudioProcessing {
    public enum Model: String, CaseIterable, Sendable {
        case restore, level
    }

    private static let rate = 48_000
    private static let maximumFrames = rate * 60
    private static let rangeError = MediaError.failed("Choose 0.5 to 60 seconds of audio.")
    private static let quietError = MediaError.failed("The take is silent or too quiet. Check your microphone or choose another section.")
    private static let reuse = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/Estio/StudioCompanion/reuse-v1")

    private static var canRestore: Bool {
        #if arch(arm64)
        let files = FileManager.default
        return files.isExecutableFile(atPath: reuse.appendingPathComponent("runtime/bin/python").path)
            && ["ready", "model.safetensors", "enhance.py", "pkg/mlx_speech/generation/reuse.py"].allSatisfy {
                files.isReadableFile(atPath: reuse.appendingPathComponent($0).path)
            }
        #else
        return false
        #endif
    }

    public static var available: [Model] {
        guard FFmpeg.locate() != nil else { return [] }
        return canRestore ? [.restore, .level] : [.level]
    }

    private static let decode = ["-nostdin", "-hide_banner", "-nostats", "-xerror", "-protocol_whitelist", "file"]
    private static let encode = ["-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", "-map_metadata", "-1", "-bitexact", "-n"]

    /// Extract the first audio track, starting at the selected source time.
    /// With no end selection, decode one extra sample to detect long imports.
    public static func prepare(input: URL, start: Double, duration: Double?, output: URL) async throws {
        try Task.checkCancellation()
        guard start.isFinite, start >= 0, start < Double(Int64.max) / 1_000_000 else { throw rangeError }
        if let duration, !(0.5...60).contains(duration) { throw rangeError }
        let limit = duration.map { Int(($0 * Double(rate)).rounded()) } ?? (maximumFrames + 1)
        try await process(input: input, output: output) { ffmpeg, result in
            let seek = start == 0 ? [] : ["-ss", "\(Int64(start * 1_000_000))us"]
            let args = decode + seek + ["-i", input.path, "-map", "0:a:0", "-vn",
                "-af", "aresample=48000,atrim=end_sample=\(limit)"] + encode + [result.path]
            try await run(ffmpeg, args, in: result.deletingLastPathComponent(),
                          failure: "Could not read the audio. Choose a playable audio or video file with a sound track.")
            try validate(result)
        }
    }

    /// The input is an original take produced by prepare. Restoration always
    /// runs before levelling, and an unavailable model never falls back silently.
    public static func enhance(input: URL, model: Model, output: URL) async throws {
        try await process(input: input, output: output) { ffmpeg, result in
            let folder = result.deletingLastPathComponent()
            let frames = try validate(input)
            var source = input
            if model == .restore {
                guard canRestore else {
                    throw MediaError.failed("RE-USE needs an Apple silicon Mac with the Studio Companion voice model installed.")
                }
                source = folder.appendingPathComponent("restored.wav")
                try await run(reuse.appendingPathComponent("runtime/bin/python"),
                              ["-I", reuse.appendingPathComponent("enhance.py").path, input.path, source.path],
                              in: folder, seconds: 3600, failure: "RE-USE could not restore this take. Check the model or try Level only.")
                try validate(source, expected: frames)
            }

            // Match Companion's two passes. Linear gain preserves pauses and
            // expression. Compensate for limiter latency to keep timeline sync.
            let args = decode + ["-f", "wav", "-i", source.path, "-vn"]
            let log = folder.appendingPathComponent("loudness.txt")
            try await run(ffmpeg, args + ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
                          in: folder, log: log, failure: "Could not measure the loudness of this take.")
            let report = try String(contentsOf: log, encoding: .utf8)
            guard let match = report.firstMatch(of: #/"input_i"\s*:\s*"([^"]+)"/#),
                  let measured = Double(match.1), measured.isFinite else { throw quietError }
            let gain = min(18, -16 - measured)
            let filters = "volume=\(gain)dB,aresample=192000,alimiter=limit=0.84:level=false:latency=true,"
                + "aresample=48000,apad,atrim=end_sample=\(frames)"
            try await run(ffmpeg, args + ["-af", filters] + encode + [result.path],
                          in: folder, failure: "Could not level this take.")
            try validate(result, expected: frames)
        }
    }

    private static func process(input: URL, output: URL, operation: (URL, URL) async throws -> Void) async throws {
        try Task.checkCancellation()
        let files = FileManager.default
        guard input.isFileURL, output.isFileURL, !input.path.contains("\0"), !output.path.contains("\0"),
              try input.resolvingSymlinksInPath().resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true,
              !files.fileExists(atPath: output.path) else {
            throw MediaError.failed("Choose a local recording and a new destination file.")
        }
        guard let ffmpeg = FFmpeg.locate() else {
            throw MediaError.failed("Voice Studio needs ffmpeg. \(FFmpeg.installHint).")
        }
        let folder = output.deletingLastPathComponent().appendingPathComponent(".voice-\(UUID().uuidString)")
        try files.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? files.removeItem(at: folder) }
        let result = folder.appendingPathComponent("result.wav")
        try await operation(ffmpeg.url, result)
        try Task.checkCancellation()
        try files.moveItem(at: result, to: output)
    }

    /// Only accept a complete, bit-exact PCM take, even after a successful
    /// child process exit. Match the Companion's RMS floor of 24 PCM units.
    @discardableResult
    private static func validate(_ url: URL, expected: Int? = nil) throws -> Int {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let bytes = try handle.read(upToCount: 44 + maximumFrames * 2 + 1) ?? Data()
        let count = bytes.count - 44
        guard count >= rate, count <= maximumFrames * 2, count.isMultiple(of: 2) else { throw rangeError }
        let frames = count / 2
        let header = Data([1, 0, 1, 0, 0x80, 0xBB, 0, 0, 0, 0x77, 1, 0, 2, 0, 16, 0])
        guard bytes.starts(with: "RIFF".utf8), bytes[8..<20].elementsEqual("WAVEfmt \u{10}\0\0\0".utf8),
              bytes[20..<36] == header, bytes[36..<40].elementsEqual("data".utf8),
              bytes.withUnsafeBytes({ $0.loadUnaligned(fromByteOffset: 4, as: UInt32.self) }) == count + 36,
              bytes.withUnsafeBytes({ $0.loadUnaligned(fromByteOffset: 40, as: UInt32.self) }) == count,
              expected == nil || expected == frames else {
            throw MediaError.failed("The 48 kHz mono recording is invalid or its length changed.")
        }
        let energy = bytes.withUnsafeBytes { buffer in
            buffer.bindMemory(to: Int16.self).dropFirst(22).reduce(Int64(0)) { $0 + Int64($1) * Int64($1) }
        }
        guard energy >= Int64(frames * 24 * 24) else { throw quietError }
        return frames
    }

    /// A Finder launch has a minimal PATH. Use absolute executables, an
    /// isolated offline environment and no inherited credentials or stdin.
    private static func run(_ tool: URL, _ args: [String], in folder: URL, seconds: Int = 60,
                            log: URL? = nil, failure: String) async throws {
        try Task.checkCancellation()
        let process = Process()
        process.executableURL = tool
        process.arguments = args
        process.currentDirectoryURL = folder
        process.environment = [
            "HOME": FileManager.default.homeDirectoryForCurrentUser.path,
            "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", "HF_HUB_OFFLINE": "1"
        ]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        if let log {
            try Data().write(to: log, options: .withoutOverwriting)
            process.standardError = try FileHandle(forWritingTo: log)
        }
        let deadline = ContinuousClock.now.advanced(by: .seconds(seconds))
        try process.run()
        do {
            while process.isRunning {
                guard ContinuousClock.now < deadline else { throw MediaError.failed("Voice processing timed out. Try a shorter take.") }
                try await Task.sleep(for: .milliseconds(50))
            }
        } catch {
            if process.isRunning {
                kill(process.processIdentifier, SIGKILL)
                try await Blocking.run { process.waitUntilExit() }
            }
            throw error
        }
        try Task.checkCancellation()
        guard process.terminationStatus == 0 else { throw MediaError.failed(failure) }
    }
}
