import Foundation
import TandemCore
import TandemMedia

/// The sheet keeps its target even when the playhead moves during a preview.
@MainActor
struct VoiceStudioTimeline {
    struct Source: Equatable, Sendable {
        let url: URL
        let start: Double
        let duration: Double
        let name: String
        fileprivate let mediaID: String
    }

    let source: Source?
    let applied: Source?
    let usingEnhanced: Bool
    let position: Time
    let issue: String?

    private let model: EditorModel
    private let revision: Int
    private let track: Track?
    private let target: Clip?
    private let sceneLimit: Time?
    private static let narrationTracks = ["voice", "narration", "voiceover"]
    // The offset is in media time, so later trims and splits still find the
    // same samples in the dry take. Media IDs survive a project folder move.
    private static let dryPrefix = "voiceStudio:dry:"
    private static let enhancedPrefix = "voiceStudio:enhanced:"

    init(model: EditorModel, at: Time? = nil) {
        let ids = at == nil ? Set(model.selection.flatMap { model.project.linkedClipIDs(of: $0) }) : []
        let clips = model.project.audioTracks.flatMap(\.clips).filter { ids.contains($0.id) }
        self.init(model: model, clips: clips, fallback: at ?? model.playhead)
    }

    init(model: EditorModel, sceneStart: Time, sceneEnd: Time) {
        let clips = model.project.audioTracks.filter { Self.narrationTracks.contains($0.name.lowercased()) }
            .flatMap(\.clips).filter { $0.start < sceneEnd && $0.end > sceneStart }
        self.init(model: model, clips: clips, fallback: sceneStart, sceneEnd: sceneEnd)
    }

    private init(model: EditorModel, clips: [Clip], fallback: Time, sceneEnd: Time? = nil) {
        sceneLimit = sceneEnd
        self.model = model
        revision = model.revision
        let clip = clips.count == 1 ? clips.first : nil
        target = clip
        position = max(clip?.start ?? fallback, sceneEnd == nil ? .zero : fallback)
        let project = model.project
        let track = clip.flatMap { project.track(containingClip: $0.id) } ?? project.track(named: "Voice", kind: .audio)
        self.track = track
        var issue: String?
        var source: Source?
        var applied: Source?
        var usingEnhanced = false
        if clips.count > 1 {
            issue = "Select one voice clip to edit."
        } else if let clip, let sceneEnd, clip.start < fallback || clip.end > sceneEnd {
            issue = "This voice spans multiple scenes. Select it on the timeline to edit the whole clip, or split it first."
        } else if track?.locked == true {
            issue = "Unlock the audio track before editing its voice."
        } else if track?.muted == true || (project.audioTracks.contains { $0.solo && !$0.muted } && track?.solo != true) {
            issue = "Unmute the audio track and check the solo buttons first."
        } else if let clip {
            do {
                guard clip.enabled, clip.audio?.muted != true else {
                    throw EditError.invalid("Enable and unmute the audio clip first.")
                }
                guard !clip.freezeFrame, clip.speed > 0, clip.sourceStart >= .zero, clip.sourceDuration > .zero else {
                    throw EditError.invalid("Select a playing clip within the bounds of its audio file.")
                }
                func read(_ id: String?, offset: Time) throws -> Source {
                    guard let id, let item = project.media(id), item.hasAudio,
                          let length = item.duration, offset >= -clip.sourceStart,
                          offset <= length - clip.sourceEnd + .overlapTolerance else {
                        throw EditError.invalid("The voice clip extends outside its source. Check the original file and trim.")
                    }
                    let url = model.folder.url(for: item)
                    guard FileManager.default.isReadableFile(atPath: url.path) else {
                        throw EditError.invalid("Relink \(url.lastPathComponent) before editing this voice.")
                    }
                    return Source(url: url, start: (offset + clip.sourceStart).seconds, duration: clip.sourceDuration.seconds,
                                  name: clip.name ?? url.lastPathComponent, mediaID: id)
                }
                let current = try read(clip.mediaID, offset: .zero)
                if let tag = clip.tags.first(where: { $0.hasPrefix(Self.dryPrefix) || $0.hasPrefix(Self.enhancedPrefix) }) {
                    usingEnhanced = tag.hasPrefix(Self.dryPrefix)
                    let prefix = usingEnhanced ? Self.dryPrefix : Self.enhancedPrefix
                    let parts = tag.dropFirst(prefix.count).split(separator: ":", maxSplits: 1)
                    guard parts.count == 2, let offset = Int64(parts[0]) else {
                        throw EditError.invalid("The alternate voice reference is incomplete.")
                    }
                    let alternate = try read(String(parts[1]), offset: Time(flicks: offset))
                    source = usingEnhanced ? alternate : current
                    applied = usingEnhanced ? current : alternate
                } else {
                    source = current
                }
            } catch {
                issue = error.localizedDescription
            }
        }
        self.issue = issue
        self.source = source
        self.applied = applied
        self.usingEnhanced = usingEnhanced
    }

    enum Fit { case extend, trim(start: Time) }

    struct Overrun {
        let extra: Time
        let sourceWindow: Time
        let movesLater: Bool
        let timelineWindow: Time
        let extensionCommands: Result<[EditCommand], Error>

        var trimIssue: String? {
            sourceWindow < Time(seconds: 0.5) ? "Voice Studio needs at least 0.5 seconds to reopen a trimmed take." : nil
        }

        var extensionIssue: String? {
            if case .failure(let error) = extensionCommands {
                if case EditError.invalid(let reason) = error { return reason }
                return error.localizedDescription
            }
            return nil
        }
    }

    /// The scene can contain a lead-in. Only the space after the actual voice
    /// start is available. A linked voice must stay aligned with its picture.
    func overrun(for length: Time) -> Overrun? {
        guard let sceneLimit else { return nil }
        let linked = target?.linkGroup != nil
        let end = target.flatMap { $0.linkGroup == nil ? nil : $0.end } ?? sceneLimit
        let speed = target?.speed ?? 1
        let extra = position + length.scaled(by: 1 / speed) - end
        guard extra > .zero else { return nil }
        let plan = Result {
            guard !linked else { throw EditError.invalid("Unlink the voice from its picture before extending it.") }
            return try SceneEdits.extendScene(endingAt: end, by: extra, in: model.project)
        }
        let window = end - position
        return Overrun(extra: extra, sourceWindow: window.scaled(by: speed),
                       movesLater: end < model.project.duration, timelineWindow: window, extensionCommands: plan)
    }

    /// Pass originalURL for a new take. A saved comparison switches between
    /// existing media IDs without copying either WAV again.
    func apply(url: URL, enhanced: Bool, originalURL: URL? = nil, reuseEnhanced: Bool = false,
               fit: Fit? = nil) async throws {
        if let issue { throw EditError.invalid(issue) }
        let coordinator = model.session.coordinator
        guard coordinator.revision == revision else { throw EditError.invalid("The project changed. Reopen Voice Studio.") }

        // Probe outside the folder scan, then publish both files together.
        let files = FileManager.default
        let folder = model.folder
        let id = UUID().uuidString
        let staging = folder.supportFolder.appendingPathComponent(id)
        let destination = folder.root.appendingPathComponent("source/Voice Studio/\(id)")
        let existing = originalURL == nil ? (enhanced ? (reuseEnhanced ? applied : nil) : source) : nil
        var commands: [EditCommand] = []
        let content: ClipContent
        let length: Time
        defer { if existing == nil { try? files.removeItem(at: staging) } }
        if let existing {
            guard FileManager.default.isReadableFile(atPath: existing.url.path) else {
                throw EditError.invalid("Relink the voice file and reopen Voice Studio.")
            }
            if usingEnhanced == enhanced { return }
            content = .media(mediaID: existing.mediaID)
            length = Time(seconds: existing.duration)
        } else {
            try files.createDirectory(at: staging, withIntermediateDirectories: true)
            let take = try await Self.prepare(url, name: enhanced ? "Enhanced" : "Original", in: staging, to: destination, folder: folder)
            guard let duration = take.duration, duration > .zero else { throw EditError.invalid("The recording is empty.") }
            commands.append(.addMedia(item: take))
            content = .media(mediaID: take.id)
            length = duration
        }
        var clip = target ?? Clip(name: "Voice", content: content, start: position, duration: length)
        clip.content = content
        clip.sourceStart = Time(seconds: existing?.start ?? 0)
        var checkEnd: Time?
        if (originalURL != nil || target == nil), let sceneLimit, let overrun = overrun(for: length) {
            switch fit {
            case .extend:
                commands += try overrun.extensionCommands.get()
                clip.duration = sceneLimit + overrun.extra - position
                // The suffix, including narration on other tracks, will move
                // before this clip is placed. Only check the original interval.
                checkEnd = sceneLimit
            case .trim(let start):
                if let issue = overrun.trimIssue { throw EditError.invalid(issue) }
                guard start >= .zero, start + overrun.sourceWindow <= length else {
                    throw EditError.invalid("Choose a section inside the recording.")
                }
                clip.sourceStart = start
                clip.duration = overrun.timelineWindow
            case nil:
                throw EditError.overlap("Choose Extend scene or Trim to fit for this take.")
            }
        } else if let target, abs(length.seconds - target.sourceDuration.seconds) > Time.overlapTolerance.seconds {
            guard target.linkGroup == nil, originalURL != nil else {
                throw EditError.invalid("The recording must match the clip’s length. Use a free part of Voice for a different length.")
            }
            clip.duration = length.scaled(by: 1 / clip.speed)
        }
        let occupied = TimeRange(start: clip.start, end: checkEnd ?? clip.end)
        if let track, track.clips.contains(where: { $0.id != clip.id && $0.range.overlaps(occupied) }) {
            throw EditError.overlap("There is another clip on \(track.name) here. Shorten this take or choose a free part of the track.")
        }
        // A replacement may already be part of an intentional mix. Check only
        // the time a new voice would add, leaving music and camera sound alone.
        let added = TimeRange(start: target?.end ?? clip.start, end: occupied.end)
        let soloing = model.project.audioTracks.contains { $0.solo && !$0.muted }
        if !added.isEmpty, let other = model.project.audioTracks.first(where: { other in
            other.id != track?.id && !other.muted && (!soloing || other.solo)
                && Self.narrationTracks.contains(other.name.lowercased())
                && other.clips.contains { $0.enabled && $0.audio?.muted != true && $0.range.overlaps(added) }
        }) {
            throw EditError.overlap("A voice already plays on \(other.name) here. Select that clip to replace it or choose another time.")
        }
        clip.tags.removeAll { $0.hasPrefix(Self.dryPrefix) || $0.hasPrefix(Self.enhancedPrefix) }
        if let originalURL {
            // A new mic take or import replaces both sides of the comparison.
            if enhanced {
                let dry = try await Self.prepare(originalURL, name: "Original", in: staging, to: destination, folder: folder)
                guard dry.duration == length else { throw EditError.invalid("The original and enhanced recordings have different lengths.") }
                commands.append(.addMedia(item: dry))
                clip.tags.append("\(Self.dryPrefix)0:\(dry.id)")
            }
        } else if let alternate = enhanced ? source : applied {
            let prefix = enhanced ? Self.dryPrefix : Self.enhancedPrefix
            let offset = Time(seconds: alternate.start) - clip.sourceStart
            clip.tags.append("\(prefix)\(offset.flicks):\(alternate.mediaID)")
        }
        var audio = clip.audio ?? AudioProperties()
        audio.voiceIsolation = 0
        audio.normalizeTo = nil
        for index in audio.effects.indices where EffectRegistry.dynamicsTypes.contains(audio.effects[index].type) {
            audio.effects[index].enabled = false
        }
        clip.audio = audio
        if let target {
            let patch = try JSONValue.mergePatch(from: .from(target), to: .from(clip)) ?? .object([:])
            commands.append(.updateClip(clipID: target.id, patch: patch))
        } else {
            let trackID = track?.id ?? IDs.make("trk")
            if track == nil { commands.append(.addTrack(kind: .audio, name: "Voice", id: trackID)) }
            commands.append(.insertClip(trackID: trackID, clip: clip, mode: .place))
        }
        try Task.checkCancellation()
        if existing == nil {
            try files.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            try files.moveItem(at: staging, to: destination)
        }
        do {
            try coordinator.apply(EditBatch(label: target == nil ? "Add voice" : "Replace voice",
                                            commands: commands, expectedRevision: revision))
        } catch {
            if existing == nil { try? files.removeItem(at: destination) }
            throw error
        }
        model.refresh()
        model.selection = [clip.id]
        model.focusedClipID = clip.id
        model.session.analysis.requestNeeded(for: model.project)
    }

    nonisolated private static func prepare(_ url: URL, name: String, in staging: URL, to destination: URL,
                                            folder: ProjectFolder) async throws -> MediaItem {
        let file = staging.appendingPathComponent("\(name) \(destination.lastPathComponent.prefix(8)).wav")
        try FileManager.default.copyItem(at: url, to: file)
        var item = try await MediaScanner.probe(file, folder: folder)
        guard item.kind == .audio, item.hasAudio else { throw EditError.invalid("Choose an audio recording.") }
        item.path = folder.path(for: destination.appendingPathComponent(file.lastPathComponent))
        item.role = .camera
        return item
    }
}
