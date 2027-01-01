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

    var body: some Scene {
        WindowGroup {
            TabView {
                Group {
                    if relay.paired {
                        JobsView(relay: relay, carrier: carrier)
                    } else {
                        PairingView(lineLabel: carrier.lineLabel, lineID: carrier.lineID, onPaired: relay.connected)
                    }
                }
                .tabItem { Label("Relay", systemImage: "antenna.radiowaves.left.and.right") }
                CarrierInboxView(store: carrier)
                    .tabItem { Label("Inbox", systemImage: "tray") }
            }
            .onChange(of: phase, initial: true) { _, value in
                relay.setActive(value == .active)
                if value == .active { carrier.refresh() }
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
