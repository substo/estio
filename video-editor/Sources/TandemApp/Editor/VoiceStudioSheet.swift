import SwiftUI
import TandemCore
import TandemMedia

extension EditorModel {
    func openVoiceStudio(at position: Time? = nil, enhanceNow: Bool = false) {
        presentVoice(VoiceStudioTimeline(model: self, at: position), script: "", enhanceNow: enhanceNow)
    }

    func openVoiceStudioForScene(start: Time, end: Time, script: String) {
        presentVoice(VoiceStudioTimeline(model: self, sceneStart: start, sceneEnd: end), script: script, enhanceNow: false)
    }

    private func presentVoice(_ target: VoiceStudioTimeline, script: String, enhanceNow: Bool) {
        guard voiceStudio == nil, !showExportSheet else { return }
        playback.pause()
        let studio = VoiceStudioSession(timeline: target, script: script)
        voiceStudio = studio
        studio.openSelection(enhanceNow: enhanceNow)
    }

    func dismissVoiceStudio() {
        voiceStudio?.close()
        voiceStudio = nil
    }
}

extension ProjectWindowController {
    @objc func recordVoice(_ sender: Any?) { model.openVoiceStudio(at: model.playhead) }
    @objc func reviewVoice(_ sender: Any?) { model.openVoiceStudio() }
}

struct VoiceStudioSheet: View {
    @ObservedObject var studio: VoiceStudioSession
    let timecode: String
    let dismiss: () -> Void
    private var idle: Bool { studio.phase == .idle }
    private var isReplacement: Bool { studio.timeline.source != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                Image(systemName: "waveform").font(.title2).foregroundStyle(Theme.amber.color)
                Text("Voice Studio").font(.ui(18, .semibold))
                Spacer()
                Text(timecode).monospacedDigit().foregroundStyle(Theme.textSecondary.color)
            }
            if !studio.script.isEmpty {
                ScrollView {
                    Text(studio.script).font(.ui(15)).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                }
                .frame(maxHeight: 76)
                .padding(12)
                .background(Theme.field.color, in: RoundedRectangle(cornerRadius: 8))
            }
            if let issue = studio.timeline.issue {
                Text(issue).fixedSize(horizontal: false, vertical: true)
            } else if studio.available.isEmpty {
                Text("Install FFmpeg on this Mac to prepare and enhance voice recordings.")
            } else {
                recording
                Divider()
                controls
                if studio.original != nil && studio.phase != .recording && studio.phase != .opening {
                    VoiceComparison(studio: studio)
                    if let overrun = studio.overrun { fitControls(overrun).disabled(!idle) }
                }
            }
            if let error = studio.problem {
                Text(error).font(.ui(12)).foregroundStyle(Theme.amber.color).fixedSize(horizontal: false, vertical: true)
            }
            Divider()
            HStack {
                Button("Cancel", action: dismiss).keyboardShortcut(.cancelAction).disabled(studio.phase == .saving)
                Spacer()
                if studio.enhanced != nil {
                    Button { studio.export() } label: { Label("Save enhanced WAV…", systemImage: "square.and.arrow.down") }
                        .disabled(!idle)
                }
                if studio.original != nil {
                    Button(studio.usingEnhanced ? "Use enhanced" : "Use original") { studio.apply(dismiss: dismiss) }
                        .buttonStyle(.borderedProminent).tint(Theme.amber.color).foregroundStyle(Theme.onAmber.color)
                        .disabled(!idle || (studio.trimToFit ? studio.overrun?.trimIssue : studio.overrun?.extensionIssue) != nil)
                }
            }
        }
        .padding(22)
        .frame(width: 492)
        .background(Theme.raised.color)
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled(studio.phase == .saving)
        .onDisappear { studio.close() }
    }

    private func fitControls(_ overrun: VoiceStudioTimeline.Overrun) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Picker("Long take", selection: $studio.trimToFit) {
                Text(String(format: "Extend scene by %.2f s", overrun.extra.seconds)).tag(false)
                Text(String(format: "Trim to fit · %.2f s", overrun.sourceWindow.seconds)).tag(true)
            }
            .labelsHidden().pickerStyle(.segmented).accessibilityLabel("Long take")
            if studio.trimToFit, let issue = overrun.trimIssue {
                Text(issue).foregroundStyle(Theme.amber.color)
            } else if studio.trimToFit {
                HStack {
                    Text("Keep")
                    Slider(value: $studio.trimStart, in: 0...max(studio.maxTrimStart, 0.00001))
                        .accessibilityLabel("Start of recording to keep").tint(Theme.amber.color)
                    Text(String(format: "%.2f – %.2f s", studio.trimStart, studio.trimStart + overrun.sourceWindow.seconds))
                        .monospacedDigit()
                }
                Text("Preview plays this section. The full recording stays in the project.")
                    .foregroundStyle(Theme.textSecondary.color)
            } else if let issue = overrun.extensionIssue {
                Text(issue + (overrun.trimIssue == nil ? " You can still trim this take." : "")).foregroundStyle(Theme.amber.color)
            } else {
                Text(overrun.movesLater
                     ? "Keep the full take. Hold the picture and move later clips and markers together."
                     : "Keep the full take and hold the picture through the end of the voice.")
                    .foregroundStyle(Theme.textSecondary.color)
            }
        }
        .font(.ui(12)).fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var recording: some View {
        switch studio.phase {
        case .recording:
            RecordingMeter(mic: studio.microphone)
        case .idle:
            HStack {
                Button { studio.beginRecording() } label: {
                    Label(studio.original == nil ? "Record voice" : "Record again", systemImage: "mic.fill")
                }
                Button("Choose audio…") { studio.chooseAudio() }
                Spacer()
                Text("Record up to 59 sec").font(.ui(11.5)).foregroundStyle(Theme.textMuted.color)
            }
            if studio.overrun == nil {
                Text(isReplacement ? "Use a take to replace the selected audio. You can undo this edit." :
                        "Use a take to add it to the Voice track at the displayed time.")
                    .font(.ui(12)).foregroundStyle(Theme.textSecondary.color)
            }
        default:
            HStack {
                ProgressView().controlSize(.small)
                Text(progress).font(.ui(13))
                Spacer()
                if studio.phase != .saving { Button("Stop") { studio.cancelOperation() } }
            }
        }
    }

    private var progress: String {
        switch studio.phase {
        case .enhancing: return "Enhancing on this Mac…"
        case .opening: return "Waiting for microphone access…"
        case .saving: return "Saving take…"
        default: return "Preparing audio…"
        }
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Picker("Model", selection: $studio.method) {
                    ForEach(studio.available, id: \.self) { method in
                        Text(method.voiceTitle + " · Mac").tag(Optional(method))
                    }
                }
                .labelsHidden().accessibilityLabel("Enhancement model")
                Button { studio.enhance() } label: { Label("Enhance", systemImage: "sparkles") }
                    .disabled(studio.original == nil || studio.hasCurrentResult)
            }
            Toggle("Auto-enhance after recording", isOn: $studio.automatic)
                .toggleStyle(.checkbox)
            if !studio.available.contains(.restore) {
                Text("Install NVIDIA RE-USE on this Mac for noise and echo removal.")
                    .font(.ui(11.5)).foregroundStyle(Theme.textSecondary.color)
            }
        }
        .disabled(!idle)
    }
}

private struct RecordingMeter: View {
    @ObservedObject var mic: VoiceStudioMicrophone

    var body: some View {
        HStack(spacing: 12) {
            Button { mic.stop() } label: { Label("Stop recording", systemImage: "stop.fill") }
                .buttonStyle(.borderedProminent).tint(Theme.red.color)
            ProgressView(value: mic.level).tint(Theme.green.color).accessibilityLabel("Microphone level")
            Text(String(format: "%.1f s", mic.seconds)).monospacedDigit()
        }
    }
}

private struct VoiceComparison: View {
    @ObservedObject var studio: VoiceStudioSession
    @State private var update = Date.now

    var body: some View {
        VStack(spacing: 10) {
            if studio.enhanced != nil {
                Picker("Listen", selection: Binding(get: { studio.usingEnhanced }, set: studio.select)) {
                    Text("A · Original").tag(false)
                    Text("B · Enhanced").tag(true)
                }
                .labelsHidden().pickerStyle(.segmented).disabled(studio.phase == .saving)
            }
            HStack {
                Text(studio.name).lineLimit(1).truncationMode(.middle)
                Spacer()
                if studio.usingEnhanced { Text(studio.enhancedLabel).foregroundStyle(Theme.amber.color) }
            }
            .font(.ui(12))
            TimelineView(.periodic(from: update, by: 0.1)) { _ in
                HStack(spacing: 10) {
                    Button {
                        studio.togglePlayback()
                        update = .now
                    } label: {
                        Image(systemName: studio.playing ? "pause.fill" : "play.fill").frame(width: 18)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(studio.playing ? "Pause" : "Play")
                    Slider(value: Binding(get: { studio.position }, set: studio.seek), in: 0...max(studio.previewDuration, 0.01))
                        .tint(Theme.amber.color).accessibilityLabel("Playback position")
                    Text(String(format: "%.1f / %.1f s", studio.position, studio.previewDuration))
                        .font(.ui(11.5)).monospacedDigit().foregroundStyle(Theme.textSecondary.color)
                }
            }
        }
        .padding(12)
        .background(Theme.field.color, in: RoundedRectangle(cornerRadius: 10))
    }
}
