import MessageUI
import SwiftUI

struct JobsView: View {
    @ObservedObject var relay: RelayController
    @ObservedObject var carrier: CarrierStore
    @State private var confirmUnpair = false
    @State private var confirmStart = false
    private let account = Persistence.shared

    var body: some View {
        NavigationStack {
            List {
                if account.isCarrier {
                    Section {
                        Label(relay.running ? "Relay active" : "Relay paused",
                              systemImage: relay.running ? "antenna.radiowaves.left.and.right" : "pause.circle")
                            .font(.headline)
                        LabeledContent("Business line", value: account.carrierLine ?? "Unavailable")
                        LabeledContent("Test recipient", value: account.carrierPeer ?? "Unavailable")
                        Text(carrier.statusText).font(.footnote).foregroundStyle(.secondary)
                        Button(relay.running ? "Pause relay" : "Start relay") {
                            if relay.running { relay.toggle() } else { confirmStart = true }
                        }
                        .disabled(!relay.running && (!carrier.ready || account.lineID != carrier.lineID))
                    } footer: {
                        Text("Keep \(RelayEdition.appName) open. Check that the selected SIM matches the business line. The phone cannot verify its own number.")
                    }
                } else {
                    Section("Waiting for approval") {
                        if let job = relay.approval {
                            Text(job.to).font(.headline)
                            Text(job.body)
                            Button("Review in Messages") { Task { await relay.decide(job, send: true) } }
                                .disabled(relay.busy || !MFMessageComposeViewController.canSendText())
                            if !MFMessageComposeViewController.canSendText() {
                                Text("Messages is unavailable. Check your cellular plan.").font(.footnote)
                            }
                            Button("Cancel SMS", role: .destructive) { Task { await relay.decide(job, send: false) } }
                                .disabled(relay.busy)
                        } else {
                            ContentUnavailableView("No pending messages", systemImage: "checkmark.message",
                                description: Text("Review each queued message here before you send it."))
                        }
                    }
                }
                TunnelSection(tunnel: relay.tunnel)
                if let notice = relay.notice {
                    Section { Label(notice, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                }
                Section {
                    if let outcome = relay.outcome { Text(outcome) }
                    if let last = relay.lastSync { LabeledContent("Last check") { Text(last, style: .time) } }
                    Button("Check now") {
                        carrier.refresh()
                        Task { await relay.tick(carrier) }
                    }.disabled(relay.busy)
                    Button("Unpair iPhone", role: .destructive) { confirmUnpair = true }.disabled(relay.busy)
                }
            }
            .navigationTitle(RelayEdition.appName)
            .confirmationDialog("Unpair this iPhone?", isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button("Unpair", role: .destructive) { Task { await relay.unpair() } }
            } message: {
                Text(account.isCarrier
                     ? "This revokes \(RelayEdition.name) access. Local carrier messages stay in Inbox. Change the default carrier app in Settings to restore Messages."
                     : "This revokes \(RelayEdition.name) access. Messages on this iPhone stay in Messages.")
            }
            .alert("Allow remote SMS?", isPresented: $confirmStart) {
                Button("Cancel", role: .cancel) {}
                Button("Start relay") { relay.toggle() }
            } message: {
                Text("\(RelayEdition.name) can send to \(account.carrierPeer ?? "") using \(account.carrierLine ?? "") without further taps. Eligible replies from this number will be shared with the team. Carrier charges may apply.")
            }
            .sheet(item: $relay.composer) { job in
                MessageComposer(recipient: job.to, body: job.body) { result in
                    relay.composed(job, result: result == .sent ? "sent" : result == .cancelled ? "cancelled" : "failed")
                }.interactiveDismissDisabled()
            }
        }
    }
}
