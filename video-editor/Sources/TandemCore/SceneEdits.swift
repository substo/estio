/// Plans one coordinator edit from the same snapshot that supplied the scene.
/// A scene is a time range, not a persistent group of clips.
public enum SceneEdits {
    public enum Action: Equatable, Sendable {
        case earlier, later, move(to: Int), duplicate, delete, replace(mediaID: String)
    }

    public static func batch(for action: Action, scene: TimelineScene, in project: Project, revision: Int) throws -> EditBatch {
        let scenes = TimelineScene.scenes(in: project)
        guard let index = scenes.firstIndex(of: scene), scene.end > scene.start else {
            throw EditError.invalid("The timeline changed. Select the scene again.")
        }
        let timelineEnd = project.duration
        let boundaries = project.markers.filter { isBoundary($0) && $0.time >= .zero && $0.time < timelineEnd }
        guard Set(boundaries.map(\.time)).count == boundaries.count else {
            throw EditError.invalid("Keep only one chapter or section marker at each scene start.")
        }
        // Editing normalizes every link after each command, even on unrelated tracks.
        var linkCounts: [String: Int] = [:]
        for track in project.allTracks {
            for clip in track.clips {
                if let group = clip.linkGroup { linkCounts[group, default: 0] += 1 }
            }
        }
        guard !linkCounts.values.contains(1) else {
            throw EditError.invalid("A clip has lost its linked partner. Unlink it before editing scenes.")
        }

        let duration = scene.end - scene.start
        let label: String
        var commands: [EditCommand] = []
        switch action {
        case .earlier, .later, .move:
            let destination: Int
            if case .move(let target) = action { destination = target }
            else { destination = index + (action == .earlier ? -1 : 1) }
            guard scenes.indices.contains(destination), index != destination else {
                throw EditError.invalid("Choose a different scene position.")
            }
            // Exchange the dragged row with the contiguous range it passes.
            // No intermediate edits or temporary timeline state reach the viewer.
            let start = scenes[min(index, destination)].start
            let end = scenes[max(index, destination)].end
            let split = destination < index ? scene.start : scene.end
            let left = try Block(in: project, start: start, end: split)
            let right = try Block(in: project, start: split, end: end)
            guard boundaries.isEmpty || boundaries.contains(where: { $0.time == start }) else {
                throw EditError.invalid("Mark the start of both scenes before moving them.")
            }
            // Project.duration ends with the last clip. A trailing gap would disappear.
            guard end < timelineEnd || left.clips.contains(where: { $0.clip.end == split }) else {
                throw EditError.invalid("Fill the gap at the end of the earlier scene before moving it to the end.")
            }
            label = destination < index ? "Move scene earlier" : "Move scene later"
            let park = timelineEnd - start
            let shift = split - start
            let back = end - split
            commands += left.moveClips(by: park)
            commands += right.move(by: -shift)
            commands += left.moveClips(by: back - park)
            commands += left.moveMarkers(by: back)
        case .duplicate, .delete:
            let selected = try Block(in: project, start: scene.start, end: scene.end)
            let later = try Block(in: project, start: scene.end)
            if action == .duplicate {
                guard selected.boundary != nil || (boundaries.isEmpty && (scene.pictureID != nil || scene.voiceID != nil)) else {
                    throw EditError.invalid("Add a chapter or section marker at the start of this scene before duplicating it.")
                }
                label = "Duplicate scene"
                commands += later.move(by: duration)
                commands += selected.duplicate(by: duration)
            } else {
                label = "Delete scene"
                commands += selected.remove()
                commands += later.move(by: -duration)
            }
        case .replace(let mediaID):
            label = "Replace scene picture"
            commands.append(try replacement(mediaID, for: scene, in: project))
        }
        guard !commands.isEmpty else {
            throw EditError.invalid("Choose a scene that contains clips or a chapter or section marker.")
        }
        return EditBatch(label: label, commands: commands, expectedRevision: revision)
    }

    /// Open room at the old cut before placing a longer voice in the same batch.
    /// Do not split sound, borrow unused footage or slide just the unlocked tracks.
    public static func extendScene(endingAt cut: Time, by extra: Time, in project: Project) throws -> [EditCommand] {
        guard extra > .zero else { return [] }
        var commands = try Block(in: project, start: cut).move(by: extra)
        for marker in project.markers where isBoundary(marker) && marker.duration > .zero && marker.time + marker.duration == cut {
            commands.append(.updateMarker(markerID: marker.id, patch: .object(["duration": .number((marker.duration + extra).seconds)])))
        }
        for track in project.videoTracks where !track.hidden {
            for clip in track.clips where clip.enabled && clip.end == cut {
                guard !track.locked else { throw EditError.invalid("Unlock “\(track.name)” to extend the scene.") }
                guard !track.transitions.contains(where: { $0.fromClipID == clip.id || $0.toClipID == clip.id }) else {
                    throw EditError.invalid("Remove the transition on “\(track.name)” before extending the scene.")
                }
                if let id = clip.mediaID, let item = project.media(id), item.kind == .video, !clip.freezeFrame {
                    // Hold the frame actually visible before this cut, even on a trimmed source.
                    let frame = project.settings.frameRate.frameDuration
                    let last = max(clip.start, cut - frame)
                    var source = max(.zero, clip.sourceTime(atTimelineTime: last))
                    if let limit = item.duration { source = min(source, max(.zero, limit - frame)) }
                    let hold = Clip(content: clip.content, start: cut, duration: extra, sourceStart: source,
                                    freezeFrame: true, video: clip.resolvedVideo(at: last - clip.start))
                    commands.append(.insertClip(trackID: track.id, clip: hold, mode: .place))
                } else {
                    commands.append(.updateClip(clipID: clip.id, patch: .object(["duration": .number((clip.duration + extra).seconds)])))
                }
            }
        }
        return commands
    }

    private static func isBoundary(_ marker: Marker) -> Bool {
        marker.kind == .chapter || marker.kind == .section
    }

    /// One scene, or the whole suffix that must move together to open or close a gap.
    private struct Block {
        let start: Time
        var clips: [(trackID: String, clip: Clip)] = []
        var markers: [Marker] = []
        var boundary: Marker? { markers.first(where: isBoundary) }
        var ids: [String] { clips.map { $0.clip.id } }

        init(in project: Project, start: Time, end: Time? = nil) throws {
            self.start = start
            for track in project.allTracks {
                for clip in track.clips where clip.end > start {
                    if let end, clip.start >= end { break }
                    guard clip.start >= start, end.map({ clip.end <= $0 }) ?? true else {
                        throw EditError.invalid("A clip on “\(track.name)” crosses a scene boundary. Split it or adjust the scene markers first.")
                    }
                    guard !track.locked else {
                        throw EditError.invalid("Unlock “\(track.name)” before editing this scene.")
                    }
                    clips.append((track.id, clip))
                }
            }
            let members = Set(ids)
            let links = Set(clips.compactMap { $0.clip.linkGroup })
            for track in project.allTracks {
                for clip in track.clips where !members.contains(clip.id) {
                    if let group = clip.linkGroup, links.contains(group) {
                        throw EditError.invalid("A link crosses a scene boundary. Unlink the clips or adjust the markers first.")
                    }
                }
                for transition in track.transitions {
                    let tied = [transition.fromClipID, transition.toClipID, transition.soundClipID].compactMap { $0 }
                    // A transition wholly in the suffix travels intact with its clips.
                    if tied.contains(where: members.contains), end != nil || !tied.allSatisfy(members.contains) {
                        throw EditError.invalid("Remove the transition on “\(track.name)” before editing this scene.")
                    }
                }
            }
            for marker in project.markers {
                if let end, marker.time >= end { continue }
                if marker.time < start && marker.time + marker.duration <= start { continue }
                guard marker.time >= start, end.map({ marker.time + marker.duration <= $0 }) ?? true else {
                    throw EditError.invalid("Adjust the range of “\(marker.name)” so it stays within one scene.")
                }
                markers.append(marker)
            }
        }

        func moveClips(by delta: Time) -> [EditCommand] {
            clips.isEmpty ? [] : [.moveClips(clipIDs: ids, delta: delta, includeLinked: false)]
        }

        func moveMarkers(by delta: Time) -> [EditCommand] {
            markers.map { .updateMarker(markerID: $0.id, patch: .object(["time": .number(($0.time + delta).seconds)])) }
        }

        func move(by delta: Time) -> [EditCommand] {
            moveClips(by: delta) + moveMarkers(by: delta)
        }

        func duplicate(by delta: Time) -> [EditCommand] {
            var commands: [EditCommand] = []
            var groups: [String: [String]] = [:]
            for (trackID, clip) in clips {
                var copy = clip
                copy.id = IDs.make("clip")
                copy.start += delta
                // Each command clears one-member links. Link copies only after all inserts.
                copy.linkGroup = nil
                if let group = clip.linkGroup { groups[group, default: []].append(copy.id) }
                commands.append(.insertClip(trackID: trackID, clip: copy))
            }
            for group in groups.values where group.count > 1 {
                commands.append(.link(clipIDs: group))
            }
            if var copy = boundary {
                copy.id = IDs.make("mk")
                copy.time += delta
                commands.append(.addMarker(marker: copy))
            }
            return commands
        }

        func remove() -> [EditCommand] {
            var commands: [EditCommand] = []
            if !clips.isEmpty { commands.append(.removeClips(clipIDs: ids, ripple: false, includeLinked: false)) }
            for marker in markers {
                if isBoundary(marker) {
                    commands.append(.removeMarker(markerID: marker.id))
                } else if marker.time != start {
                    // Keep unresolved comments and other annotations at the cut.
                    commands.append(.updateMarker(markerID: marker.id, patch: .object(["time": .number(start.seconds)])))
                }
            }
            return commands
        }
    }

    private static func replacement(_ mediaID: String, for scene: TimelineScene, in project: Project) throws -> EditCommand {
        let range = TimeRange(start: scene.start, end: scene.end)
        let pictures = project.videoTracks.flatMap { $0.clips(intersecting: range) }.filter { clip in
            switch clip.content {
            case .text, .adjustment: return false
            case .media, .solid, .graphic: return true
            }
        }
        guard pictures.count == 1, let clip = pictures.first, clip.id == scene.pictureID,
              clip.start >= scene.start, clip.end <= scene.end, let track = project.track(containingClip: clip.id) else {
            throw EditError.invalid("Choose a scene with one picture that does not cross a scene boundary.")
        }
        guard !track.locked else { throw EditError.invalid("Unlock “\(track.name)” before replacing the picture.") }
        if let group = clip.linkGroup, project.allTracks.contains(where: { track in
            track.clips.contains { $0.linkGroup == group && ($0.start < scene.start || $0.end > scene.end) }
        }) {
            throw EditError.invalid("The picture links to another scene. Unlink it before replacing it.")
        }
        guard !track.transitions.contains(where: { $0.fromClipID == clip.id || $0.toClipID == clip.id }) else {
            throw EditError.invalid("Remove the transition on this picture before replacing it.")
        }
        guard let media = project.media(mediaID), media.role != .sticker,
              media.kind == .image || (media.kind == .video && media.hasVideo) else {
            throw EditError.invalid("Choose a photo or video from this project's media.")
        }
        guard media.kind == .image || (media.duration ?? .zero) >= clip.duration.scaled(by: clip.speed) else {
            throw EditError.invalid("Choose a longer video or a photo to cover this picture.")
        }
        var replacement = clip
        replacement.content = .media(mediaID: mediaID)
        replacement.sourceStart = .zero
        replacement.freezeFrame = false
        replacement.holdEdges = false
        guard let patch = try JSONValue.mergePatch(from: .from(clip), to: .from(replacement)) else {
            throw EditError.invalid("Choose a different picture.")
        }
        return .updateClip(clipID: clip.id, patch: patch)
    }
}
