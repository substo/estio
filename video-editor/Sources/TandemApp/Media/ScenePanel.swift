import SwiftUI
import TandemAPI
import TandemCore

/// Derive once per project change. Playback ticks only invalidate the list below.
struct ScenePanel: View {
    let model: EditorModel
    @State private var offline: Set<String> = []

    var body: some View {
        let project = model.project
        let scenes = TimelineScene.scenes(in: project)
        if scenes.isEmpty {
            VStack(spacing: 10) {
                Image(systemName: "rectangle.stack").font(.title2)
                Text("Add a picture or voice clip to the timeline to see scenes.")
                    .multilineTextAlignment(.center)
                Button("Browse media") { model.libraryTab = .media }
            }
            .font(.ui(12))
            .foregroundStyle(Theme.textSecondary.color)
            .padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            SceneList(model: model, scenes: scenes, revision: model.revision, offline: offline)
                .task(id: model.revision) {
                    let folder = model.folder
                    let missing = await Task.detached(priority: .utility) {
                        Set(MediaRelinker.missing(in: project, folder: folder).map(\.id))
                    }.value
                    if !Task.isCancelled { offline = missing }
                }
        }
    }
}

/// Only an opaque row reference leaves the panel, never script or project data.
struct SceneDrag {
    let window: UUID
    let revision: Int
    private var prefix: String { "substo-scene/\(window)/\(revision)/" }
    func token(at index: Int) -> String { prefix + String(index) }
    func index(for token: String) -> Int? {
        guard token.hasPrefix(prefix) else { return nil }
        return Int(token.dropFirst(prefix.count))
    }
}

private struct SceneList: View {
    let model: EditorModel
    let scenes: [TimelineScene]
    let revision: Int
    let offline: Set<String>
    @State private var focusedScene: String?
    @State private var window = UUID()
    @State private var dropIndex: Int?

    var body: some View {
        let drag = SceneDrag(window: window, revision: revision)
        let time = model.playhead
        let playing = scenes.last(where: { $0.start <= time })?.id
        let active = focusedScene ?? playing
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(spacing: 4) {
                    ForEach(Array(scenes.enumerated()), id: \.element.id) { index, scene in
                        SceneRow(model: model, scene: scene, revision: revision, number: index + 1,
                                 last: index == scenes.count - 1, active: scene.id == active, offline: offline)
                            .draggable(drag.token(at: index))
                            .dropDestination(for: String.self) { items, _ in
                                guard items.count == 1, let from = drag.index(for: items[0]),
                                      scenes.indices.contains(from), from != index else { return false }
                                return model.editScene(.move(to: index), scene: scenes[from], revision: revision)
                            } isTargeted: { hovering in
                                if hovering { dropIndex = index }
                                else if dropIndex == index { dropIndex = nil }
                            }
                            .overlay {
                                if dropIndex == index {
                                    RoundedRectangle(cornerRadius: 7).stroke(Theme.amber.color).allowsHitTesting(false)
                                }
                            }
                            .id(scene.id)
                    }
                }
                .padding(8)
            }
            .onChange(of: model.focusedClipID) { _, id in
                guard let id, let clip = model.project.clip(id) else { focusedScene = nil; return }
                let point = clip.start <= time && time < clip.end ? time : clip.start
                focusedScene = scenes.last(where: { $0.start <= point })?.id
            }
            .onChange(of: time) { focusedScene = nil }
            .onChange(of: revision) { focusedScene = nil }
            .onChange(of: active, initial: true) { _, id in
                if let id { reader.scrollTo(id) }
            }
        }
    }
}

private struct SceneRow: View {
    let model: EditorModel
    let scene: TimelineScene
    let revision: Int
    let number: Int
    let last: Bool
    let active: Bool
    let offline: Set<String>

    private var picture: Clip? { scene.pictureID.flatMap(model.project.clip) }

    private var warnings: String {
        var problems: [String] = []
        if let id = picture?.mediaID, offline.contains(id) { problems.append("Picture offline") }
        else if scene.missingPicture { problems.append(picture == nil ? "No picture" : "Picture gap") }
        if let id = scene.voiceID.flatMap(model.project.clip)?.mediaID, offline.contains(id) { problems.append("Voice offline") }
        else if scene.missingAudio { problems.append("No voice") }
        return problems.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Button {
                model.selectScene(scene)
            } label: {
                HStack(spacing: 9) {
                    thumbnail.frame(width: 60, height: 38).clipped()
                    VStack(alignment: .leading, spacing: 3) {
                        Text(scene.title).font(.ui(12, .semibold)).lineLimit(1)
                        Text("\(Timecode.string(scene.start, rate: model.frameRate)) – \(Timecode.string(scene.end, rate: model.frameRate))")
                            .font(.ui(10.5)).monospacedDigit().foregroundStyle(Theme.textSecondary.color)
                            .lineLimit(1).minimumScaleFactor(0.8)
                        if !scene.script.isEmpty {
                            Text(scene.script).font(.ui(11.5)).lineLimit(3).foregroundStyle(Theme.textStrong.color)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .tip("Go to scene \(number)" + (scene.script.isEmpty ? "" : "\n\(scene.script)"))
            if !warnings.isEmpty {
                Label(warnings, systemImage: "exclamationmark.triangle")
                    .font(.ui(10.5)).foregroundStyle(Theme.amber.color)
            }
            HStack {
                Button {
                    model.selectScene(scene)
                    model.openVoiceStudioForScene(start: scene.start, end: scene.end, script: scene.script)
                } label: {
                    Label("Record voice", systemImage: "mic.fill").font(.ui(11, .medium))
                }
                .buttonStyle(.plain)
                .tip("Record voice for scene \(number)")
                Spacer()
                Menu {
                    Button("Move earlier") { edit(.earlier) }.disabled(number == 1)
                    Button("Move later") { edit(.later) }.disabled(last)
                    Button("Duplicate scene") { edit(.duplicate) }
                    Menu("Replace picture") {
                        let options = model.project.media.filter { ($0.kind == .image || $0.hasVideo) && !offline.contains($0.id) }
                        if options.isEmpty { Text("Add a photo or video in Media.") }
                        ForEach(options) { item in
                            Button(item.path) { edit(.replace(mediaID: item.id)) }
                        }
                    }.disabled(picture == nil)
                    Divider()
                    Button("Delete scene", role: .destructive) { edit(.delete) }
                } label: {
                    Image(systemName: "ellipsis").frame(width: 24, height: 18).contentShape(Rectangle())
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .accessibilityLabel("Edit scene \(number)")
                .tip("Move, duplicate, replace picture or delete scene \(number)")
            }
        }
        .padding(9)
        .foregroundStyle(Theme.text.color)
        .background(RoundedRectangle(cornerRadius: 7).fill(active ? Theme.rowSelected.color : Theme.raised.color))
        .overlay(alignment: .leading) {
            if active { Capsule().fill(Theme.amber.color).frame(width: 3).padding(.vertical, 8) }
        }
    }

    @ViewBuilder private var thumbnail: some View {
        if let clip = picture, let mediaID = clip.mediaID {
            MediaThumbnail(model: model, mediaID: mediaID, sourceTime: clip.sourceTime(atTimelineTime: max(scene.start, clip.start)))
        } else if let clip = picture, case .solid(let color) = clip.content {
            RoundedRectangle(cornerRadius: 4).fill(Color(red: color.r, green: color.g, blue: color.b))
        } else {
            Image(systemName: picture == nil ? "photo" : "rectangle.stack")
                .foregroundStyle(Theme.textMuted.color)
        }
    }

    private func edit(_ action: SceneEdits.Action) {
        model.editScene(action, scene: scene, revision: revision)
    }
}

extension EditorModel {
    func selectScene(_ scene: TimelineScene) {
        playback.pause()
        playback.seek(to: scene.start)
        timeline.bringIntoView(scene.start)
        selectedTransitionID = nil
        selectedKeyframe = nil
        let id = scene.pictureID ?? scene.voiceID
        selection = id.map { Set(project.linkedClipIDs(of: $0)) } ?? []
        focusedClipID = id
    }

    @discardableResult
    func editScene(_ action: SceneEdits.Action, scene: TimelineScene, revision: Int) -> Bool {
        guard self.revision == revision else {
            show(.warning, "The timeline changed. Select the scene again.")
            return false
        }
        do {
            let batch = try SceneEdits.batch(for: action, scene: scene, in: project, revision: revision)
            let scenes = TimelineScene.scenes(in: project)
            let target: Time
            switch action {
            case .earlier: target = scenes.last(where: { $0.start < scene.start })?.start ?? .zero
            case .later: target = (scenes.first(where: { $0.start == scene.end })?.end ?? scene.end) - (scene.end - scene.start)
            case .move(let index):
                let destination = scenes[index]
                target = destination.start < scene.start ? destination.start : destination.end - (scene.end - scene.start)
            case .duplicate: target = scene.end
            case .delete, .replace: target = scene.start
            }
            guard apply(batch) != nil else { return false }
            if let next = TimelineScene.scenes(in: project).last(where: { $0.start <= target }) {
                selectScene(next)
            } else {
                playback.pause()
                playback.seek(to: .zero)
                focusedClipID = nil
                selection = []
            }
            return true
        } catch {
            show(.error, Self.describe(error))
            return false
        }
    }
}
