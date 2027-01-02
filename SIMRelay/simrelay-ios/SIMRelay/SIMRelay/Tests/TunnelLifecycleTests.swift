import Foundation

@MainActor
private final class FakeLink: TunnelSocket {
    var frames: [String] = []
    var sent: [String] = []
    var closed = false
    private var waiting: CheckedContinuation<String, Error>?

    func receive() async throws -> String {
        if closed { throw CancellationError() }
        if !frames.isEmpty { return frames.removeFirst() }
        return try await withCheckedThrowingContinuation { waiting = $0 }
    }
    func send(_ text: String) async throws {
        precondition(!closed)
        sent.append(text)
    }
    func close() {
        closed = true
        waiting?.resume(throwing: URLError(.networkConnectionLost))
        waiting = nil
    }
    func deliver(_ text: String) {
        if let waiting {
            self.waiting = nil
            waiting.resume(returning: text)
        } else { frames.append(text) }
    }
}

@main
struct TunnelLifecycleTests {
    static func until(_ check: () -> Bool) async throws {
        for _ in 0..<300 {
            if check() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        throw URLError(.timedOut)
    }

    static func main() async throws {
        let suite = "SIMRelayTests-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        var links: [FakeLink] = []
        let tunnel = WhatsAppTunnel(defaults: defaults, monitorNetwork: false) {
            let link = FakeLink()
            links.append(link)
            return link
        }
        let ready = #"{"type":"ready","bindingId":"fixture","gatewayNodeId":"test"}"#
        tunnel.setActive(true)
        tunnel.pathChanged(reachable: true, network: "wifi")
        precondition(links.isEmpty && tunnel.state == .off)
        tunnel.setPairing("test")
        tunnel.pathChanged(reachable: true, network: "wifi")
        try await until { links.count == 1 }
        precondition(links[0].sent.isEmpty && tunnel.state != .online)
        links[0].deliver(ready)
        try await until { tunnel.state == .online }
        links[0].deliver(#"{"type":"ping"}"#)
        try await until { links[0].sent.count == 2 }
        precondition(links[0].sent[0].contains("hello") && links[0].sent[1].contains("pong"))
        tunnel.pathChanged(reachable: true, network: "cellular")
        try await until { links.count == 2 }
        precondition(links[0].closed)
        links[1].deliver(ready)
        try await until { tunnel.state == .online }
        precondition(links[1].sent[0].contains("cellular"))
        links[1].close()
        try await until { links.count == 3 }
        links[2].deliver(ready)
        try await until { tunnel.state == .online }
        tunnel.setActive(false)
        precondition(!links[2].closed && tunnel.linking)
        tunnel.setActive(true)
        precondition(!links[2].closed && !tunnel.linking)
        tunnel.setActive(false)
        tunnel.protectedDataUnavailable()
        precondition(links[2].closed && tunnel.state == .inactive)
        tunnel.setActive(true)
        tunnel.pathChanged(reachable: true, network: "wifi")
        try await until { links.count == 4 }
        tunnel.setPaused(true)
        precondition(links[3].closed && tunnel.state == .paused)
        let restarted = WhatsAppTunnel(defaults: defaults, monitorNetwork: false) { fatalError("Reopened a paused tunnel") }
        restarted.setPairing("test")
        restarted.setActive(true)
        restarted.pathChanged(reachable: true, network: "wifi")
        precondition(restarted.state == .paused)
        tunnel.setPaused(false)
        tunnel.pathChanged(reachable: true, network: "wifi")
        try await until { links.count == 5 }
        links[4].deliver(#"{"type":"open","host":"localhost","port":443,"streamId":"early"}"#)
        try await until { links[4].closed }
        precondition(links[4].sent.isEmpty)
        tunnel.setPairing(nil)
        precondition(tunnel.state == .off)

        // Only a live, accepted connection survives the app switch. No reconnect in background.
        for stop in ["timeout", "pause", "unpair", "network", "socket", "lock", "before-ready"] {
            let socket = FakeLink()
            var attempts = 0
            let switching = WhatsAppTunnel(defaults: defaults, monitorNetwork: false, switchLimit: .milliseconds(90)) {
                attempts += 1
                return socket
            }
            switching.setPairing("test-" + stop)
            switching.setActive(true)
            switching.pathChanged(reachable: true, network: "wifi")
            try await until { attempts == 1 }
            if stop != "before-ready" {
                socket.deliver(ready)
                try await until { switching.state == .online }
                try await Task.sleep(for: .milliseconds(110))
            }
            switching.setActive(false)
            switching.setActive(false)
            if stop == "before-ready" {
                precondition(socket.closed && !switching.linking)
                continue
            }
            precondition(!socket.closed && switching.linking)
            socket.deliver(#"{"type":"ping"}"#)
            try await until { socket.sent.count == 2 }
            switch stop {
            case "pause": switching.setPaused(true)
            case "unpair": switching.setPairing(nil)
            case "network": switching.pathChanged(reachable: false, network: "other")
            case "socket": socket.close()
            case "lock": switching.protectedDataUnavailable()
            default: break
            }
            try await until { socket.closed && !switching.linking }
            precondition(attempts == 1 && switching.state != .online)
        }
        print("PASS: automatic switch, timed expiry, background ping, pause, unpair, network change, lock, socket loss and pre-handshake exit")

        // Simulate an exchange that completes after unpairing despite cancellation.
        var resume: CheckedContinuation<Void, Never>?
        let late = FakeLink()
        let stale = WhatsAppTunnel(defaults: defaults, monitorNetwork: false) {
            await withCheckedContinuation { resume = $0 }
            return late
        }
        stale.setPairing("old")
        stale.setActive(true)
        stale.pathChanged(reachable: true, network: "wifi")
        try await until { resume != nil }
        stale.setPairing(nil)
        resume?.resume()
        try await until { late.closed }
        precondition(late.sent.isEmpty && stale.state == .off)
        print("PASS: ready, heartbeat, network changes, reconnect, pause, lock, resume and stale grants")
        if let raw = ProcessInfo.processInfo.environment["SIMRELAY_TEST_PORT"], let port = UInt16(raw) {
            // Loopback fixture only. Production credentials always go through APIService.
            let url = URL(string: "ws://127.0.0.1:\(port)/v1/device")!
            let real = WhatsAppTunnel(defaults: defaults, monitorNetwork: false) {
                GatewaySocket(grant: (url, "synthetic"))
            }
            real.setPairing("fixture")
            real.setActive(true)
            real.pathChanged(reachable: true, network: "wifi")
            try await until { real.state == .online }
            try await until { real.state == .retrying }
            real.setPairing(nil)
            print("PASS: loopback URLSession WebSocket lifecycle")
        }
    }
}
