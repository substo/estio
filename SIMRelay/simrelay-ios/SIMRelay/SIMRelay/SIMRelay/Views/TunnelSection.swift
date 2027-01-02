import SwiftUI

struct TunnelSection: View {
    @ObservedObject var tunnel: WhatsAppTunnel

    private var status: String {
        switch tunnel.state {
        case .off: "Not enabled for this pairing"
        case .paused: "Paused"
        case .inactive: "Waiting for \(RelayEdition.appName) to reopen"
        case .offline: "Waiting for a network"
        case .connecting: "Connecting to \(RelayEdition.name)"
        case .online: "Connected via " + (tunnel.network == "wifi" ? "Wi-Fi" : tunnel.network)
        case .retrying: "Connection lost. Retrying automatically."
        case .needsBinding: "Check the assigned phone in \(RelayEdition.name)’s WhatsApp settings."
        case .denied: "\(RelayEdition.name) could not verify the connection. Check the pairing."
        }
    }

    var body: some View {
        Section {
            Label(status, systemImage: tunnel.state == .online ? "checkmark.circle.fill" : "network")
            if tunnel.state != .off {
                Button(tunnel.paused ? "Resume routing" : "Pause routing") {
                    tunnel.setPaused(!tunnel.paused)
                }
                if !tunnel.paused && tunnel.state != .online && tunnel.state != .connecting {
                    Button("Reconnect now") { tunnel.retry() }
                }
            }
        } header: {
            Text("WhatsApp Web routing")
        } footer: {
            if tunnel.state == .off {
                Text("To enable routing, pair again with a code that allows WhatsApp Web.")
            } else if tunnel.state == .online {
                Text("Scan the code in WhatsApp under Settings → Linked Devices. If you use mobile-only routing, return to \(RelayEdition.appName) and keep it open. With automatic routing, you can leave this app.")
            } else {
                Text("This iPhone can provide a connection while \(RelayEdition.appName) is open. Check the active network in Devices on the web.")
            }
        }
    }
}
