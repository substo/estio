import Foundation
import Network

// No real DNS, TCP, or WebSocket operations.
@MainActor
private final class FakeTCP: WhatsAppTCP {
    var cancelled = false
    var readPending: CheckedContinuation<(Data?, Bool), Never>?
    var writes: [Data] = []
    var completions: [@MainActor @Sendable (Bool) -> Void] = []
    var failConnect = false

    func connect() async throws {
        if failConnect { throw URLError(.cannotConnectToHost) }
    }

    func read() async -> (data: Data?, ended: Bool) {
        await withCheckedContinuation { readPending = $0 }
    }

    func receive(_ data: Data?, ended: Bool) {
        let pending = readPending
        readPending = nil
        pending?.resume(returning: (data, ended))
    }

    func write(_ data: Data, completion: @escaping @MainActor @Sendable (Bool) -> Void) {
        writes.append(data)
        completions.append(completion)
    }

    func cancel() {
        cancelled = true
        receive(nil, ended: true)
    }
}

@MainActor
private final class Gateway {
    var sent: [[String: Any]] = []
    var lookups: [(host: String, operation: Operation, reply: WhatsAppDestination.Completion)] = []
    var pinned: [NWEndpoint.Host] = []
    var sockets: [FakeTCP] = []
    var holdData: CheckedContinuation<Void, Never>?

    func makeStreams(openTimeout: Duration = .seconds(15), idleTimeout: Duration = .seconds(120)) -> WhatsAppStreams {
        WhatsAppStreams(send: { text in
            let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
            self.sent.append(frame)
            if frame["type"] as? String == "data" {
                await withCheckedContinuation { self.holdData = $0 }
            }
        }, resolve: { host, reply in
            let operation = BlockOperation()
            self.lookups.append((host, operation, reply))
            return operation
        }, connect: { address in
            self.pinned.append(address)
            let socket = FakeTCP()
            self.sockets.append(socket)
            return socket
        }, openTimeout: openTimeout, idleTimeout: idleTimeout)
    }

    var types: [String] { sent.map { $0["type"] as! String } }
}

@main
struct WhatsAppStreamsTests {
    private static let first: NWEndpoint.Host = "31.13.70.49"
    private static let second: NWEndpoint.Host = "2a03:2880:1::1"
    private static let close = #"{"type":"close","streamId":"s"}"#

    private static func open(_ host: String = "web.whatsapp.com", id: String = "s", port: Int = 443, extra: String = "") -> String {
        #"{"type":"open","streamId":"\#(id)","host":"\#(host)","port":\#(port)\#(extra)}"#
    }

    private static func data(_ encoded: String, id: String = "s") -> String {
        #"{"type":"data","streamId":"\#(id)","data":"\#(encoded)"}"#
    }

    private static func until(_ condition: () -> Bool, line: UInt = #line) async {
        for _ in 0..<1000 {
            if condition() { return }
            await Task.yield()
        }
        fatalError("Condition failed at line \(line)")
    }

    static func main() async throws {
        try await policy()
        try await transfer()
        try await cancellation()
        try await limits()
        try await aggregateLimit()
        print("WhatsApp streams passed (offline)")
    }

    private static func policy() async throws {
        let gateway = Gateway()
        let streams = gateway.makeStreams()
        defer { streams.close() }
        for host in ["whatsapp.com", "WHATSAPP.NET.", "cdn.fbcdn.net"] {
            precondition(WhatsAppDestination.canonicalHost(host) != nil)
        }
        for host in ["", "notwhatsapp.com", "whatsapp.com.evil", "youtube.com", "127.0.0.1",
                     "[::1]", "1.1.1.1", "x@web.whatsapp.com", ".whatsapp.net", "x..whatsapp.net",
                     "a-.whatsapp.net", "é.whatsapp.net", "whatsapp.com..", "fbcdn.net:443"] {
            try await streams.handle(open(host))
        }
        try await streams.handle(open(port: 80))
        for tag in [#","listener":"trends""#, #","listener":"studio""#, #","listener":null"#, #","platform":"facebook""#] {
            try await streams.handle(open("cdn.fbcdn.net", extra: tag))
        }
        precondition(gateway.lookups.isEmpty && gateway.sent.count == 19)
        precondition(gateway.sent.allSatisfy { $0["type"] as? String == "open_result" && $0["ok"] as? Bool == false })
        precondition(WhatsAppDestination.isPublic("64:ff9b::808:808"))
        for bad: NWEndpoint.Host in ["0.0.0.0", "127.1.2.3", "100.64.1.2", "169.254.169.254", "10.0.0.1",
                                    "172.16.0.1", "192.168.1.1", "198.18.1.1", "203.0.113.1", "224.1.1.1",
                                    "::", "::1", "::ffff:192.168.1.1", "64:ff9b::a00:1", "2002:a00:1::",
                                    "2001:db8::1", "fc00::1", "fe80::1", "ff00::1", "other.example"] {
            let count = gateway.sent.count
            try await streams.handle(open())
            gateway.lookups.last!.reply([first, bad])
            await until { gateway.sent.count > count }
            precondition(gateway.sent.last!["ok"] as? Bool == false && gateway.pinned.isEmpty)
        }
        let before = gateway.sent.count
        try await streams.handle(open())
        gateway.lookups.last!.reply([])
        await until { gateway.lookups.last!.operation.isCancelled && gateway.sent.count > before }
        precondition(gateway.pinned.isEmpty)
    }

    private static func transfer() async throws {
        let gateway = Gateway()
        let streams = gateway.makeStreams()
        defer { streams.close() }
        try await streams.handle(open("WEB.WhatsApp.Com."))
        precondition(gateway.lookups[0].host == "web.whatsapp.com")
        gateway.lookups[0].reply([second, first])
        let tcp = gateway.sockets[0]
        await until { tcp.readPending != nil }
        precondition(gateway.pinned == [second] && gateway.lookups.count == 1)
        precondition(gateway.types == ["open_result"] && gateway.sent[0]["ok"] as? Bool == true)
        try await streams.handle(data("AP8="))
        try await streams.handle(data("AQ=="))
        precondition(tcp.writes == [Data([0, 255]), Data([1])])
        tcp.completions.forEach { $0(true) }
        tcp.receive(Data([255, 0]), ended: false)
        await until { gateway.holdData != nil }
        precondition(tcp.readPending == nil && gateway.sent[1]["data"] as? String == "/wA=")
        gateway.holdData!.resume()
        gateway.holdData = nil
        await until { tcp.readPending != nil }
        tcp.receive(Data([42]), ended: true)
        await until { gateway.holdData != nil }
        gateway.holdData!.resume()
        await until { gateway.types.last == "close" }
        precondition(tcp.cancelled && gateway.types == ["open_result", "data", "data", "close"])
        precondition(gateway.sent.allSatisfy { $0["streamId"] as? String == "s" })
    }

    private static func cancellation() async throws {
        let gateway = Gateway()
        let streams = gateway.makeStreams()
        try await streams.handle(open())
        try await streams.handle(close)
        try await streams.handle(open())
        gateway.lookups[0].reply([first])
        precondition(gateway.lookups[0].operation.isCancelled && gateway.pinned.isEmpty)
        gateway.lookups[1].reply([first])
        await until { gateway.sockets[0].readPending != nil }
        try await streams.handle(data("AA=="))
        try await streams.handle(close)
        try await streams.handle(open())
        gateway.sockets[0].completions[0](false)
        gateway.lookups[2].reply([second])
        await until { gateway.sockets[1].readPending != nil }
        try await streams.handle(open(id: "other"))
        streams.close()
        gateway.lookups[3].reply([first])
        try await streams.handle(open())
        precondition(gateway.sockets.count == 2 && gateway.sockets.allSatisfy(\.cancelled))
        precondition(gateway.types == ["open_result", "open_result"] && gateway.lookups.count == 4)
    }

    private static func aggregateLimit() async throws {
        let gateway = Gateway()
        let streams = gateway.makeStreams()
        defer { streams.close() }
        for index in 0...8 {
            try await streams.handle(open(id: String(index)))
            gateway.lookups[index].reply([first])
        }
        await until { gateway.sent.count == 9 }
        let block = Data(repeating: 0, count: 256 * 1024).base64EncodedString()
        for index in 0..<8 {
            let frame = data(block, id: String(index))
            for _ in 0..<4 { try await streams.handle(frame) }
        }
        try await streams.handle(data("AA==", id: "8"))
        precondition(gateway.sockets[8].cancelled && gateway.sockets[8].writes.isEmpty)
        precondition(gateway.sockets.prefix(8).allSatisfy { !$0.cancelled && $0.writes.count == 4 })
        gateway.sockets[0].completions[0](true)
        try await streams.handle(data(block, id: "0"))
        precondition(gateway.sockets[0].writes.count == 5)
    }

    private static func limits() async throws {
        let gateway = Gateway()
        let streams = gateway.makeStreams()
        for index in 0...64 { try await streams.handle(open(id: String(index))) }
        precondition(gateway.lookups.count == 64 && gateway.sent.first?["ok"] as? Bool == false)
        try await streams.handle(open(id: "1"))
        precondition(gateway.lookups[1].operation.isCancelled)
        do {
            try await streams.handle(data(String(repeating: "A", count: 512 * 1024)))
            fatalError("Accepted oversized frame")
        } catch {}
        streams.close()
        precondition(gateway.lookups.allSatisfy { $0.operation.isCancelled })

        let timed = Gateway()
        let waiting = timed.makeStreams(openTimeout: .zero)
        try await waiting.handle(open())
        await until { timed.sent.count == 1 }
        timed.lookups[0].reply([first])
        precondition(timed.pinned.isEmpty && timed.sent[0]["ok"] as? Bool == false)
        waiting.close()

        for mode in ["idle", "connect", "bytes", "writes", "base64"] {
            let fixture = Gateway()
            let relay = fixture.makeStreams(idleTimeout: mode == "idle" ? .zero : .seconds(120))
            try await relay.handle(open())
            fixture.lookups[0].reply([first])
            let tcp = fixture.sockets[0]
            tcp.failConnect = mode == "connect"
            await until { !fixture.sent.isEmpty }
            if mode == "connect" {
                precondition(fixture.sent[0]["ok"] as? Bool == false && tcp.cancelled)
            } else {
                if mode == "bytes" {
                    let chunk = data(Data(repeating: 1, count: 300 * 1024).base64EncodedString())
                    for _ in 0..<4 { try await relay.handle(chunk) }
                    precondition(tcp.writes.count == 3)
                } else if mode == "writes" {
                    for _ in 0...64 { try await relay.handle(data("AA==")) }
                    precondition(tcp.writes.count == 64)
                } else if mode == "base64" {
                    try await relay.handle(data("!"))
                    precondition(tcp.writes.isEmpty)
                }
                await until { fixture.types.last == "close" }
                precondition(tcp.cancelled)
            }
            relay.close()
        }
    }
}
