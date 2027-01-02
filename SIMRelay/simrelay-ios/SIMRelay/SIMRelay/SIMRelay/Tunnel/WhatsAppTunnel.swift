import Combine
import Foundation
import Network
#if canImport(UIKit)
import UIKit
#endif

@MainActor
final class WhatsAppTunnel: ObservableObject {
    enum State: Equatable {
        case off, paused, inactive, offline, connecting, online, retrying, needsBinding, denied
    }

    @Published private(set) var state: State = .off
    @Published private(set) var network = "unknown"
    @Published private(set) var paused = false
    private(set) var linking = false
    private let switchLimit: Duration
    private var linkingID: UUID?
    private var linkingTimer: Task<Void, Never>?
    #if canImport(UIKit)
    private var linkingTask = UIBackgroundTaskIdentifier.invalid
    #endif
    private let defaults: UserDefaults
    private let connect: () async throws -> TunnelSocket
    private let monitorNetwork: Bool
    private var monitor: NWPathMonitor?
    private var active = false
    private var reachable = false
    private var pairedDevice: String?
    private var runner: Task<Void, Never>?
    private var streams: WhatsAppStreams?
    private var socket: TunnelSocket?
    private var generation = UUID()
    private var lastControl = ContinuousClock.now

    init(defaults: UserDefaults = .standard, monitorNetwork: Bool = true, switchLimit: Duration = .seconds(45),
         connect: @escaping () async throws -> TunnelSocket = {
             let grant = try await APIService.shared.tunnelGrant()
             try Task.checkCancellation()
             return GatewaySocket(grant: grant)
         }) {
        self.defaults = defaults
        self.monitorNetwork = monitorNetwork
        self.switchLimit = min(switchLimit, .seconds(45))
        self.connect = connect
    }

    // Only the pairing response and device-only key grant this permission.
    func setPairing(_ device: String?) {
        guard pairedDevice != device else { return }
        pairedDevice = device
        paused = device != nil && defaults.string(forKey: "whatsappPausedDevice") == device
        if device == nil { defaults.removeObject(forKey: "whatsappPausedDevice") }
        reconcile()
    }

    func setActive(_ value: Bool) {
        guard active != value else { return }
        // Start the short grace period at the switch, never while waiting for a QR.
        // iOS does not tell us which app will become active.
        if !value && state == .online && socket != nil && !paused && pairedDevice != nil {
            beginLinking()
        }
        active = value
        if linking {
            if active { cancelLinking() }
            return
        }
        reconcile()
    }

    func protectedDataUnavailable() {
        active = false
        reconcile()
    }

    private func beginLinking() {
        let id = UUID()
        #if canImport(UIKit)
        linkingTask = UIApplication.shared.beginBackgroundTask(withName: "Link WhatsApp Web") { [weak self] in
            Task { @MainActor [weak self] in
                guard self?.linkingID == id else { return }
                self?.endLinking()
            }
        }
        guard linkingTask != .invalid else { return }
        #endif
        linkingID = id
        linking = true
        linkingTimer = Task { [weak self, switchLimit] in
            do { try await Task.sleep(for: switchLimit) } catch { return }
            guard self?.linkingID == id else { return }
            self?.endLinking()
        }
    }

    private func endLinking() {
        cancelLinking()
        if !active { reconcile() }
    }

    private func cancelLinking() {
        guard linking else { return }
        linkingID = nil
        linking = false
        linkingTimer?.cancel()
        linkingTimer = nil
        #if canImport(UIKit)
        UIApplication.shared.endBackgroundTask(linkingTask)
        linkingTask = .invalid
        #endif
    }

    func setPaused(_ value: Bool) {
        guard let pairedDevice else { return }
        defaults.set(value ? pairedDevice : nil, forKey: "whatsappPausedDevice")
        paused = value
        reconcile()
    }

    func retry() { reconcile() }

    private func reconcile() {
        cancelLinking()
        generation = UUID()
        runner?.cancel()
        runner = nil
        closeLink()
        guard pairedDevice != nil, !paused, active else {
            monitor?.cancel()
            monitor = nil
            reachable = false
            network = "unknown"
            state = pairedDevice == nil ? .off : (paused ? .paused : .inactive)
            return
        }
        if monitor == nil, monitorNetwork {
            let watcher = NWPathMonitor()
            monitor = watcher
            watcher.pathUpdateHandler = { [weak self, weak watcher] path in
                let kind = path.usesInterfaceType(.wifi) ? "wifi" :
                    path.usesInterfaceType(.cellular) ? "cellular" :
                    path.usesInterfaceType(.wiredEthernet) ? "ethernet" : "other"
                Task { @MainActor [weak self, weak watcher] in
                    guard let self, let watcher, self.monitor === watcher else { return }
                    self.pathChanged(reachable: path.status == .satisfied, network: kind)
                }
            }
            watcher.start(queue: .main)
        }
        guard reachable else { state = .offline; return }
        let epoch = generation
        state = .connecting
        runner = Task { [weak self] in await self?.run(epoch) }
    }

    func pathChanged(reachable: Bool, network: String) {
        // A network change must not migrate or reopen a background tunnel.
        if linking && (!reachable || network != self.network) { endLinking(); return }
        guard active, !paused, pairedDevice != nil else { return }
        let kind = ["wifi", "cellular", "ethernet", "other"].contains(network) ? network : "unknown"
        guard self.reachable != reachable || self.network != kind else { return }
        self.reachable = reachable
        self.network = kind
        reconcile()
    }

    private func closeLink() {
        streams?.close()
        streams = nil
        socket?.close()
        socket = nil
    }

    private func run(_ epoch: UUID) async {
        var backoff = 1
        while !Task.isCancelled, epoch == generation {
            do {
                let link = try await connect()
                guard epoch == generation, !Task.isCancelled else { link.close(); return }
                socket = link
                try await serve(link, epoch: epoch)
            } catch {
                guard epoch == generation, !Task.isCancelled else { return }
                // An interrupted QR scan cannot create new background connections.
                if !active { reconcile(); return }
                cancelLinking()
                if state == .online { backoff = 1 }
                closeLink()
                switch error {
                case APIError.serverError(403): state = .needsBinding
                case APIError.unauthorized, APIError.invalidResponse, APIError.missingCredentials: state = .denied
                default: state = .retrying
                }
                if state == .needsBinding || state == .denied { backoff = 30 }
                do { try await Task.sleep(for: .milliseconds(Int.random(in: 500...1000) * backoff)) }
                catch { return }
                backoff = min(60, backoff * 2)
            }
        }
    }

    private func serve(_ link: TunnelSocket, epoch: UUID) async throws {
        lastControl = .now
        let watchdog = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
                guard let self, self.generation == epoch else { return }
                let limit: Duration = self.state == .online ? .seconds(50) : .seconds(20)
                if self.lastControl.duration(to: .now) >= limit {
                    self.closeLink()
                    return
                }
            }
        }
        defer { watchdog.cancel() }

        // A successful HTTP upgrade alone does not mean the gateway accepted the grant.
        let welcome = try await link.receive()
        guard epoch == generation, !Task.isCancelled else { throw CancellationError() }
        guard let frame = try JSONSerialization.jsonObject(with: Data(welcome.utf8)) as? [String: Any],
              frame["type"] as? String == "ready",
              (frame["bindingId"] as? String)?.isEmpty == false,
              (frame["gatewayNodeId"] as? String)?.isEmpty == false else { throw URLError(.badServerResponse) }
        try await link.send(#"{"type":"hello","networkType":"\#(network)"}"#)
        guard generation == epoch, !Task.isCancelled else { throw CancellationError() }
        lastControl = .now
        state = .online
        let router = WhatsAppStreams { [weak self] text in
            guard let self, self.generation == epoch, self.socket === link else { throw CancellationError() }
            try await link.send(text)
        }
        streams = router
        struct Header: Decodable { let type: String }
        while generation == epoch, !Task.isCancelled {
            let text = try await link.receive()
            guard generation == epoch, !Task.isCancelled else { throw CancellationError() }
            switch try JSONDecoder().decode(Header.self, from: Data(text.utf8)).type {
            case "ping":
                lastControl = .now
                try await link.send(#"{"type":"pong","networkType":"\#(network)"}"#)
            case "open", "data", "close": try await router.handle(text)
            default: throw URLError(.badServerResponse)
            }
        }
    }
}
