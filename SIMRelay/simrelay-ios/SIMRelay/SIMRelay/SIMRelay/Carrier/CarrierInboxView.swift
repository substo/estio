import SwiftUI

struct CarrierInboxView: View {
    @ObservedObject var store: CarrierStore
    @State private var draft: Draft?

    private struct Draft: Identifiable {
        let id: String // Keep the original line even if the SIM changes with the sheet open.
        let label: String
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Label(store.statusText, systemImage: store.ready ? "antenna.radiowaves.left.and.right" : "exclamationmark.triangle")
                        .font(.subheadline)
                } footer: {
                    Text("Use one dedicated test SIM. This app receives all carrier messages. MMS and RCS previews are limited. Attachments cannot be opened here.")
                }
                Section("On this iPhone") {
                    if store.messages.isEmpty {
                        ContentUnavailableView("No saved messages", systemImage: "tray",
                                               description: Text("New carrier messages appear here, even when Estio is disconnected."))
                    }
                    ForEach(CarrierThread.inbox(store.messages)) { thread in
                        NavigationLink(value: thread.id) {
                            VStack(alignment: .leading, spacing: 5) {
                                HStack {
                                    Text(thread.id.peer.isEmpty ? "Unknown sender" : thread.id.peer)
                                        .font(.headline)
                                    Spacer()
                                    Text(thread.latest.receivedAt, style: .relative)
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                                Text((thread.latest.inbound ? "" : "You: ") + thread.latest.body)
                                    .lineLimit(2).foregroundStyle(.secondary)
                                if thread.latest.state == .unknown {
                                    Label("Outcome unknown", systemImage: "questionmark.circle")
                                        .foregroundStyle(.orange).font(.caption)
                                }
                                if let line = store.lineID, thread.id.line != line {
                                    Label("Another line", systemImage: "simcard.2").font(.caption)
                                }
                            }
                            .privacySensitive()
                            .padding(.vertical, 4)
                        }
                    }
                }
            }
            .navigationTitle("Messages")
            .navigationDestination(for: CarrierThread.Key.self) { key in
                CarrierConversation(store: store, key: key).id(key)
            }
            .toolbar {
                Button("Refresh", systemImage: "arrow.clockwise") { store.refresh() }
                Button("New SMS", systemImage: "square.and.pencil") {
                    store.refresh()
                    if store.ready, let id = store.lineID, let label = store.lineLabel {
                        draft = Draft(id: id, label: label)
                    }
                }
                .disabled(!store.ready)
            }
            .onAppear { store.start() }
            .sheet(item: $draft) { line in
                CarrierComposer(store: store, lineID: line.id, lineLabel: line.label)
            }
        }
    }

}

private struct CarrierConversation: View {
    @ObservedObject var store: CarrierStore
    let key: CarrierThread.Key
    @State private var draft = ""
    @State private var sending = false
    @State private var error: String?
    @State private var uncertain = false

    private var canSend: Bool {
        store.ready && key.canReply(on: store.lineID) && !sending && !uncertain &&
            !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        let messages = CarrierThread.messages(store.messages, in: key)
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(spacing: 14) {
                    ForEach(messages) { message in
                        bubble(message).id(message.id)
                    }
                }
                .padding()
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: messages.last?.id) { _, last in
                if let last { reader.scrollTo(last, anchor: .bottom) }
            }
        }
        .navigationTitle(key.peer.isEmpty ? "Unknown sender" : key.peer)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            VStack(alignment: .leading, spacing: 8) {
                if let error { Text(error).foregroundStyle(.red).font(.callout) }
                if !key.canReply(on: key.line) {
                    Text("This sender or message type does not support SMS replies.")
                } else if !store.ready || !key.canReply(on: store.lineID) {
                    Text("The original SIM is unavailable. Check your line before replying.")
                } else {
                    Text("SMS · \(store.lineLabel ?? "Mobile line") · Carrier charges may apply")
                        .foregroundStyle(.secondary).font(.caption)
                    HStack(alignment: .bottom) {
                        TextField("Message", text: $draft, axis: .vertical)
                            .textFieldStyle(.roundedBorder)
                            .lineLimit(1...6)
                            .disabled(sending || uncertain)
                        Button(action: reply) {
                            if sending { ProgressView() }
                            else { Image(systemName: "arrow.up.circle.fill").font(.largeTitle) }
                        }
                        .frame(minWidth: 44, minHeight: 44)
                        .accessibilityLabel("Send SMS")
                        .disabled(!canSend)
                    }
                }
            }
            .padding()
            .background(.bar)
        }
        .privacySensitive()
    }

    private func bubble(_ message: CarrierRecord) -> some View {
        VStack(alignment: message.inbound ? .leading : .trailing, spacing: 4) {
            Text(message.body)
                .textSelection(.enabled)
                .padding(12)
                .background(message.inbound ? Color.secondary.opacity(0.13) : Color.accentColor.opacity(0.18),
                            in: RoundedRectangle(cornerRadius: 16))
            let status = message.inbound ? "Received" : message.state == .submitted ? "Submitted" : "Outcome unknown"
            Text("\(message.kind.rawValue) · \(status) · \(message.receivedAt.formatted(date: .abbreviated, time: .shortened))")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(message.inbound ? .trailing : .leading, 32)
        .frame(maxWidth: .infinity, alignment: message.inbound ? .leading : .trailing)
    }

    private func reply() {
        guard canSend else { return }
        let body = draft
        sending = true
        error = nil
        Task {
            defer { sending = false }
            do {
                try await store.send(to: key.peer, body: body, id: .random(in: 1...UInt32.max),
                                     expectedLine: key.line)
                draft = ""
            } catch {
                uncertain = (error as? CarrierStore.SendError) == .uncertain
                self.error = error.localizedDescription
            }
        }
    }
}

private struct CarrierComposer: View {
    @ObservedObject var store: CarrierStore
    let lineID: String
    let lineLabel: String
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focusNumber: Bool
    @State private var recipient = ""
    @State private var text = ""
    @State private var sending = false
    @State private var uncertain = false
    @State private var error: String?

    private var lineAvailable: Bool { store.ready && store.lineID == lineID }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("From", value: lineLabel)
                    TextField("Phone number", text: $recipient)
                        .keyboardType(.phonePad)
                        .textContentType(.telephoneNumber)
                        .focused($focusNumber)
                    TextField("Message", text: $text, axis: .vertical)
                        .lineLimit(4...12)
                } footer: {
                    Text("Enter one number with digits and an optional leading +. Carrier charges may apply.")
                }
                .disabled(sending || uncertain)
                if !lineAvailable {
                    Text("The original line is unavailable. Close this draft and check the SIM.")
                }
                if let error {
                    Text(error).foregroundStyle(.red)
                }
                if sending { ProgressView("Submitting SMS…") }
            }
            .navigationTitle("New SMS")
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { focusNumber = true }
            .interactiveDismissDisabled(sending)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(uncertain ? "Close" : "Cancel") { dismiss() }
                        .disabled(sending)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send", action: submit)
                        .disabled(!lineAvailable || sending || uncertain || recipient.isEmpty || text.isEmpty)
                }
            }
        }
    }

    private func submit() {
        guard lineAvailable, !sending, !uncertain else { return }
        sending = true
        error = nil
        Task {
            defer { sending = false }
            guard lineAvailable else { return }
            do {
                try await store.send(to: recipient, body: text, id: .random(in: 1...UInt32.max), expectedLine: lineID)
                dismiss()
            } catch {
                uncertain = (error as? CarrierStore.SendError) == .uncertain
                self.error = error.localizedDescription
            }
        }
    }
}
