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
            if tunnel.state == .online {
                Button(tunnel.linking ? "End QR sign-in" : "Prepare to scan a QR code") {
                    if tunnel.linking { tunnel.endLinking() } else { tunnel.beginLinking() }
                }
            }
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
            } else if tunnel.linking {
                Text("Open WhatsApp → Linked Devices. Scan the \(RelayEdition.name) QR code and return here. Routing can continue for up to 45 seconds. iOS may stop it sooner.")
            } else {
                Text("Keep \(RelayEdition.appName) open. Routing pauses when the screen locks or you leave the app. It reconnects when you return unless you paused it.")
            }
        }
    }
}
