import Foundation

/// A read-only view of a half-open stretch of the current timeline.
public struct TimelineScene: Equatable, Identifiable, Sendable {
    public let id: String
    public let start: Time
    public let end: Time
    public let title: String
    public let script: String
    public let pictureID: String?
    public let voiceID: String?
    public let missingPicture: Bool
    public let missingAudio: Bool

    public static func scenes(in project: Project) -> [TimelineScene] {
        let duration = project.duration
        guard duration > .zero else { return [] }
        let media = Dictionary(project.media.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var pictures: [ArraySlice<Clip>] = []
        var captions: [(start: Time, text: String)] = []
        for track in project.videoTracks where !track.hidden {
            let captionTrack = track.name.lowercased().contains("caption")
            var shots: [Clip] = []
            for clip in track.clips where clip.enabled && clip.duration > .zero {
                guard (clip.video?.opacity ?? 1) > 0 || clip.keyframes["video.opacity"] != nil else { continue }
                switch clip.content {
                case .media(let id):
                    guard let item = media[id], item.kind == .image || item.hasVideo,
                          item.role != .sticker, !(item.role == .graphic && item.hasAlpha) else { continue }
                    shots.append(clip)
                case .solid(let color):
                    if color.a > 0 { shots.append(clip) }
                case .graphic(let graphic):
                    if graphic.template == SectionCard.template { shots.append(clip) }
                case .text(let text):
                    if captionTrack || text.preset == "caption" || text.words != nil, let line = trimmed(text.text) {
                        captions.append((clip.start, line))
                    }
                case .adjustment: break
                }
            }
            if !shots.isEmpty { pictures.append(shots[...]) }
        }
        captions.sort { $0.start < $1.start }

        var voices = narration(in: project, media: media)

        var markers: [Time: Marker] = [:]
        for marker in project.markers where marker.kind == .chapter || marker.kind == .section {
            guard marker.time >= .zero && marker.time < duration else { continue }
            if let previous = markers[marker.time] {
                let hasNote = trimmed(marker.note) != nil
                let hadNote = trimmed(previous.note) != nil
                let preferChapter = marker.kind == .chapter && previous.kind != .chapter
                guard hasNote != hadNote ? hasNote : preferChapter else { continue }
            }
            markers[marker.time] = marker
        }
        var boundaries = markers.mapValues(\.id)
        if boundaries.isEmpty { boundaries = inferredStarts(pictures: pictures, voices: voices) }
        if boundaries[.zero] == nil { boundaries[.zero] = project.id }
        let times = boundaries.keys.sorted() + [duration]
        let frame = project.settings.frameRate.frameDuration
        var remainingCaptions = captions[...]
        var result: [TimelineScene] = []
        for (start, end) in zip(times, times.dropFirst()) {
            let marker = markers[start]
            let shots = overlapping(&pictures, start: start, end: end)
            let voice = overlapping(&voices, start: start, end: end).first
            // Assign each phrase once, even when it extends across a cut.
            let lines = remainingCaptions.prefix { $0.start < end }
            remainingCaptions.removeFirst(lines.count)
            result.append(TimelineScene(
                id: boundaries[start]!, start: start, end: end,
                title: trimmed(marker?.name) ?? "Scene \(result.count + 1)",
                script: trimmed(marker?.note) ?? lines.map(\.text).joined(separator: " "),
                pictureID: shots.first?.id, voiceID: voice?.id,
                missingPicture: hasGap(in: shots, start: start, end: end, frame: frame),
                missingAudio: voice == nil
            ))
        }
        return result
    }

    private static func trimmed(_ value: String?) -> String? {
        guard let text = value?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    private static func narration(in project: Project, media: [String: MediaItem]) -> [ArraySlice<Clip>] {
        let soloing = project.audioTracks.contains { $0.solo && !$0.muted }
        var voices: [ArraySlice<Clip>] = []
        for track in project.audioTracks where !track.muted && (!soloing || track.solo) {
            let name = track.name.lowercased()
            guard !["music", "sfx", "sound effects"].contains(name) else { continue }
            // Studio places recordings on Voice even when the scanner guessed music or SFX.
            let voiceTrack = ["voice", "narration", "voiceover"].contains(name)
            var takes: [Clip] = []
            for clip in track.clips where clip.enabled && !clip.freezeFrame && clip.audio?.muted != true {
                guard let id = clip.mediaID, let item = media[id], item.hasAudio else { continue }
                guard voiceTrack || AudioLevels.speechRoles.contains(item.role)
                    || (AudioLevels.isSpeechTrack(track) && item.role != .music && item.role != .sfx) else { continue }
                // Held frames have no sound. Only the playable part can supply a chapter's narration.
                let held = project.heldStretches(of: clip)
                var take = clip
                take.start = held.head?.end ?? clip.start
                take.duration = (held.tail?.start ?? clip.end) - take.start
                if take.duration > .zero { takes.append(take) }
            }
            if !takes.isEmpty { voices.append(takes[...]) }
        }
        return voices
    }

    private static func inferredStarts(pictures: [ArraySlice<Clip>], voices: [ArraySlice<Clip>]) -> [Time: String] {
        var starts: [Time: String] = [:]
        // V1 is the base. A higher track can supply the next shot in a gap,
        // but an overlay entering over an existing shot is not a cut.
        let shots = pictures.enumerated().flatMap { index, clips in clips.map { (track: index, clip: $0) } }
        var ends = Array(repeating: Time.zero, count: pictures.count)
        var previous = [Int: Clip]()
        for (track, shot) in shots.sorted(by: { $0.clip.start < $1.clip.start }) {
            // A held frame appended to the same shot continues the current scene.
            let continuation = shot.freezeFrame && previous[track]?.end == shot.start
                && previous[track]?.mediaID == shot.mediaID
            previous[track] = shot
            if !continuation && !ends[..<track].contains(where: { $0 > shot.start }) {
                starts[shot.start] = shot.id
            }
            ends[track] = shot.end
        }
        // A short pause between a picture cut and its line (Studio leaves
        // 0.35 s between beats) should not create a silent scene.
        var cuts = starts.keys.sorted()[...]
        var lastCut: Time?
        var voiceEnd = Time.zero
        for take in voices.flatMap({ $0 }).sorted(by: { $0.start < $1.start }) {
            while let cut = cuts.first, cut <= take.start { lastCut = cuts.removeFirst() }
            defer { voiceEnd = max(voiceEnd, take.end) }
            if let lastCut, voiceEnd <= lastCut, take.start - lastCut <= Time(seconds: 0.5) { continue }
            if starts[take.start] == nil { starts[take.start] = take.id }
        }
        return starts
    }

    /// Walk each sorted track once. A clip spanning a cut stays available for
    /// the next scene. Ties at the scene start keep the project's track order.
    private static func overlapping(_ tracks: inout [ArraySlice<Clip>], start: Time, end: Time) -> [Clip] {
        var clips: [Clip] = []
        for i in tracks.indices {
            while let first = tracks[i].first, first.end <= start { tracks[i].removeFirst() }
            clips.append(contentsOf: tracks[i].prefix { $0.start < end })
        }
        return clips.sorted { max(start, $0.start) < max(start, $1.start) }
    }

    /// Use the same one-frame threshold as QualityCheck.gaps.
    private static func hasGap(in shots: [Clip], start: Time, end: Time, frame: Time) -> Bool {
        var cursor = start
        for shot in shots {
            if shot.start - cursor >= frame { return true }
            cursor = max(cursor, shot.end)
            if cursor >= end { return false }
        }
        return shots.isEmpty || end - cursor >= frame
    }
}
