import Darwin
import Foundation
import Network

enum WhatsAppDestination {
    // Match lib/device-tunnel/policy.ts locally. No server setting can expand this list.
    static func canonicalHost(_ value: String) -> String? {
        guard value.utf8.count <= 254, value.utf8.allSatisfy({ $0 < 128 }) else { return nil }
        var host = value.lowercased()
        if host.hasSuffix(".") { host.removeLast() }
        guard host.utf8.count <= 253,
              ["whatsapp.com", "whatsapp.net", "fbcdn.net"].contains(where: {
                  host == $0 || host.hasSuffix("." + $0)
              }) else { return nil }
        for label in host.split(separator: ".", omittingEmptySubsequences: false) {
            guard (1...63).contains(label.utf8.count), label.first != "-", label.last != "-",
                  label.utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 45 })
            else { return nil }
        }
        return host
    }

    private static func publicIPv4(_ bytes: ArraySlice<UInt8>) -> Bool {
        let start = bytes.startIndex
        switch (bytes[start], bytes[start + 1], bytes[start + 2]) {
        case (0, _, _), (10, _, _), (100, 64...127, _), (127, _, _),
             (169, 254, _), (172, 16...31, _), (192, 0, 0), (192, 0, 2),
             (192, 88, 99), (192, 168, _), (198, 18...19, _), (198, 51, 100),
             (203, 0, 113), (224..., _, _): return false
        default: return true
        }
    }

    static func isPublic(_ address: NWEndpoint.Host) -> Bool {
        switch address {
        case .ipv4(let ip):
            return ip.interface == nil && publicIPv4(Array(ip.rawValue)[...])
        case .ipv6(let ip):
            guard ip.interface == nil else { return false }
            let bytes = Array(ip.rawValue)
            // Support the well-known NAT64 prefix on mobile networks only for public IPv4.
            if bytes.starts(with: [0, 0x64, 0xff, 0x9b]) && bytes[4..<12].allSatisfy({ $0 == 0 }) {
                return publicIPv4(bytes.suffix(4))
            }
            // Global unicast only. Exclude protocol assignments, documentation and 6to4.
            let prefix = UInt32(bytes[0]) << 24 | UInt32(bytes[1]) << 16 | UInt32(bytes[2]) << 8 | UInt32(bytes[3])
            return (0x20000000...0x3fffffff).contains(prefix)
                && !(0x20010000...0x200101ff).contains(prefix)
                && prefix != 0x20010db8
                && !(0x20020000...0x2002ffff).contains(prefix)
                && !(0x3fff0000...0x3fff0fff).contains(prefix)
        default: return false
        }
    }

    private static let lookups: OperationQueue = {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 4
        return queue
    }()

    typealias Completion = @MainActor @Sendable ([NWEndpoint.Host]) -> Void

    static func resolve(_ host: String, completion: @escaping Completion) -> Operation {
        // A running system lookup can outlive cancellation. Bound the queue across sessions.
        guard lookups.operationCount < 68 else {
            completion([])
            return BlockOperation()
        }
        let operation = BlockOperation {
            let answers = addresses(host)
            DispatchQueue.main.async { completion(answers) }
        }
        lookups.addOperation(operation)
        return operation
    }

    nonisolated private static func addresses(_ host: String) -> [NWEndpoint.Host] {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        hints.ai_protocol = IPPROTO_TCP
        var head: UnsafeMutablePointer<addrinfo>?
        // The root dot prevents local resolver search suffixes.
        guard getaddrinfo(host + ".", nil, &hints, &head) == 0, let head else { return [] }
        defer { freeaddrinfo(head) }
        var result: [NWEndpoint.Host] = []
        var cursor: UnsafeMutablePointer<addrinfo>? = head
        while let entry = cursor?.pointee {
            guard let raw = entry.ai_addr, result.count < 64 else { return [] }
            switch entry.ai_family {
            case AF_INET:
                var ip = raw.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
                guard let address = IPv4Address(Data(bytes: &ip, count: MemoryLayout<in_addr>.size)) else { return [] }
                result.append(.ipv4(address))
            case AF_INET6:
                var socket = raw.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { $0.pointee }
                guard socket.sin6_scope_id == 0,
                      let address = IPv6Address(Data(bytes: &socket.sin6_addr, count: MemoryLayout<in6_addr>.size))
                else { return [] }
                result.append(.ipv6(address))
            default: return []
            }
            cursor = entry.ai_next
        }
        return result
    }
}

@MainActor
protocol WhatsAppTCP: AnyObject {
    func connect() async throws
    func read() async -> (data: Data?, ended: Bool)
    func write(_ data: Data, completion: @escaping @MainActor @Sendable (Bool) -> Void)
    func cancel()
}

@MainActor
final class WhatsAppConnection: WhatsAppTCP {
    private let connection: NWConnection
    private var opening: CheckedContinuation<Void, Error>?

    init(address: NWEndpoint.Host) {
        let parameters = NWParameters.tcp
        parameters.preferNoProxies = true
        // The browser owns TLS. Never pass a name to Network for a second lookup.
        connection = NWConnection(host: address, port: 443, using: parameters)
    }

    func connect() async throws {
        try await withCheckedThrowingContinuation { continuation in
            opening = continuation
            connection.stateUpdateHandler = { [weak self] state in
                DispatchQueue.main.async { [weak self] in
                    guard let self, let opening = self.opening else { return }
                    switch state {
                    case .ready: opening.resume()
                    case .failed(let error): opening.resume(throwing: error)
                    case .cancelled: opening.resume(throwing: CancellationError())
                    default: return
                    }
                    self.opening = nil
                }
            }
            connection.start(queue: .main)
        }
    }

    func read() async -> (data: Data?, ended: Bool) {
        await withCheckedContinuation { continuation in
            connection.receive(minimumIncompleteLength: 1, maximumLength: 32 * 1024) { data, _, complete, error in
                continuation.resume(returning: (data, complete || error != nil))
            }
        }
    }

    func write(_ data: Data, completion: @escaping @MainActor @Sendable (Bool) -> Void) {
        connection.send(content: data, completion: .contentProcessed { error in
            DispatchQueue.main.async { completion(error == nil) }
        })
    }

    func cancel() {
        opening?.resume(throwing: CancellationError())
        opening = nil
        connection.forceCancel()
    }
}
