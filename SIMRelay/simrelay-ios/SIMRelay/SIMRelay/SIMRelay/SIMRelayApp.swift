import SwiftUI

@main
struct SIMRelayApp: App {
    @StateObject private var carrier: CarrierStore
    @StateObject private var relay = RelayController()
    @Environment(\.scenePhase) private var phase

    init() {
        // A carrier event can launch the app without presenting a window.
        let store = CarrierStore()
        store.start()
        _carrier = StateObject(wrappedValue: store)
    }

    @ViewBuilder private var relayView: some View {
        if relay.paired {
            JobsView(relay: relay, carrier: carrier)
        } else {
            PairingView(lineLabel: carrier.lineLabel, lineID: carrier.lineID, onPaired: relay.connected)
        }
    }

    var body: some Scene {
        WindowGroup {
            Group {
                #if SIMRELAY_APPROVAL_ONLY
                relayView
                #else
                TabView {
                    relayView
                        .tabItem { Label("Relay", systemImage: "antenna.radiowaves.left.and.right") }
                    CarrierInboxView(store: carrier)
                        .tabItem { Label("Inbox", systemImage: "tray") }
                }
                #endif
            }
            .onChange(of: phase, initial: true) { _, value in
                relay.setActive(value == .active)
                if value == .active { carrier.refresh() }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataWillBecomeUnavailableNotification)) { _ in
                relay.setActive(false)
                relay.tunnel.protectedDataUnavailable()
            }
            .task {
                if relay.paired { relay.connected() }
                while !Task.isCancelled {
                    await relay.tick(carrier)
                    try? await Task.sleep(for: .seconds(4))
                }
            }
        }
    }
}
