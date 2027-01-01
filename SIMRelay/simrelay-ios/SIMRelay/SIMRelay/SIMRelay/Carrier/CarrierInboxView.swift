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
                    ForEach(store.messages) { message in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(message.inbound ? message.sender : "To \(message.sender)")
                                .font(.headline)
                            Text(message.body)
                                .textSelection(.enabled)
                            Text("\(message.kind.rawValue) · \(state(message)) · \(message.receivedAt.formatted(date: .abbreviated, time: .shortened))")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            if store.lineID != nil && message.lineID != store.lineID {
                                Label("Another line", systemImage: "simcard.2")
                                    .font(.caption)
                            }
                        }
                        .privacySensitive()
                        .padding(.vertical, 4)
                    }
                }
            }
            .navigationTitle("Carrier inbox")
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

    private func state(_ message: CarrierRecord) -> String {
        switch message.state {
        case .received: "Received"
        case .unknown: "Outcome unknown"
        case .submitted: "Submitted"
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
                try await store.send(to: recipient, body: text, id: .random(in: 1...UInt32.max))
                dismiss()
            } catch {
                uncertain = (error as? CarrierStore.SendError) == .uncertain
                self.error = error.localizedDescription
            }
        }
    }
}
