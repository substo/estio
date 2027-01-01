import Foundation
import Network

/// One instance per authenticated, opted-in WebSocket. Closing it is permanent.
@MainActor
final class WhatsAppStreams {
    typealias Sender = @MainActor (String) async throws -> Void
    typealias Resolver = (String, @escaping WhatsAppDestination.Completion) -> Operation

    private enum FrameError: Error { case invalid }
    private final class Stream {
        let id: String
        var lookup: Operation?
        var socket: WhatsAppTCP?
        var pump: Task<Void, Never>?
        var watchdog: Task<Void, Never>?
        var ready = false
        var finished = false
        var bytes = 0
        var writes = 0
        var deadline: ContinuousClock.Instant
        var writeDeadline: ContinuousClock.Instant?
        var nextCheck: ContinuousClock.Instant?

        init(id: String, timeout: Duration) {
            self.id = id
            deadline = .now + timeout
        }

        func cancel() {
            finished = true
            lookup?.cancel()
            watchdog?.cancel()
            pump?.cancel()
            socket?.cancel()
            socket = nil
        }
    }

    private let send: Sender
    private let resolve: Resolver
    private let connect: (NWEndpoint.Host) -> WhatsAppTCP
    private let openTimeout: Duration
    private let idleTimeout: Duration
    private var streams: [String: Stream] = [:]
    private var outstanding = 0
    private var closed = false

    convenience init(send: @escaping Sender) {
        self.init(send: send, resolve: WhatsAppDestination.resolve, connect: WhatsAppConnection.init)
    }

    init(send: @escaping Sender, resolve: @escaping Resolver, connect: @escaping (NWEndpoint.Host) -> WhatsAppTCP,
         openTimeout: Duration = .seconds(15), idleTimeout: Duration = .seconds(120)) {
        self.send = send
        self.resolve = resolve
        self.connect = connect
        self.openTimeout = openTimeout
        self.idleTimeout = idleTimeout
    }

    func close() {
        closed = true
        for stream in streams.values { stream.cancel() }
        streams.removeAll()
        outstanding = 0
    }

    func handle(_ text: String) async throws {
        guard !closed else { return }
        guard text.utf8.count <= 512 * 1024,
              let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let type = frame["type"] as? String, let id = frame["streamId"] as? String,
              (1...128).contains(id.utf8.count), id.utf8.allSatisfy({ (33...126).contains($0) })
        else { throw FrameError.invalid }

        switch type {
        case "open":
            // Exact fields also exclude tagged listeners, even for shared CDN hosts.
            guard streams[id] == nil, streams.count < 64, frame.count == 4,
                  frame["port"] as? Int == 443, let raw = frame["host"] as? String,
                  let host = WhatsAppDestination.canonicalHost(raw) else {
                if let old = streams[id] { remove(old) }
                try await send(Self.frame("open_result", id, ok: false))
                return
            }
            let stream = Stream(id: id, timeout: openTimeout)
            streams[id] = stream
            watch(stream)
            stream.lookup = resolve(host) { [weak self, weak stream] answers in
                guard let self, let stream, !stream.finished else { return }
                guard let address = answers.first, answers.allSatisfy(WhatsAppDestination.isPublic),
                      ContinuousClock.now < stream.deadline else {
                    self.finish(stream)
                    return
                }
                let socket = self.connect(address)
                stream.socket = socket
                stream.pump = Task { [weak self, weak stream] in
                    guard let self, let stream, !stream.finished else { return }
                    await self.relay(stream, socket: socket)
                }
            }
        case "data":
            guard let stream = streams[id], !stream.finished else { return }
            guard frame.count == 3, stream.ready, let socket = stream.socket,
                  let encoded = frame["data"] as? String, let data = Data(base64Encoded: encoded),
                  !data.isEmpty, stream.writes < 64, stream.bytes + data.count <= 1024 * 1024,
                  outstanding + data.count <= 8 * 1024 * 1024 else {
                finish(stream)
                return
            }
            // NWConnection processes sends in submission order. Charge until contentProcessed.
            let count = data.count
            stream.bytes += count
            outstanding += count
            stream.writes += 1
            if stream.writes == 1 {
                let limit = ContinuousClock.now + .seconds(30)
                stream.writeDeadline = limit
                if let check = stream.nextCheck, limit < check { watch(stream) }
            }
            socket.write(data) { [weak self, weak stream] success in
                guard let self, let stream, !stream.finished else { return }
                stream.bytes -= count
                self.outstanding -= count
                stream.writes -= 1
                stream.writeDeadline = stream.writes == 0 ? nil : .now + .seconds(30)
                stream.deadline = .now + self.idleTimeout
                if !success { self.finish(stream) }
            }
        case "close":
            if let stream = streams[id] { remove(stream) }
        default: throw FrameError.invalid
        }
    }

    private func relay(_ stream: Stream, socket: WhatsAppTCP) async {
        do { try await socket.connect() }
        catch { finish(stream); return }
        guard !stream.finished, ContinuousClock.now < stream.deadline else { finish(stream); return }
        stream.ready = true
        stream.deadline = .now + idleTimeout
        watch(stream)
        do {
            try await send(Self.frame("open_result", stream.id, ok: true))
            // One outstanding read per stream. Wait for WSS before reading more TCP bytes.
            while !stream.finished {
                let (data, ended) = await socket.read()
                guard !stream.finished else { return }
                guard let data, !data.isEmpty else { finish(stream); return }
                stream.deadline = .now + idleTimeout
                try await send(Self.frame("data", stream.id, data: data))
                if ended { finish(stream); return }
            }
        } catch {
            if !stream.finished { close() }
        }
    }

    private func watch(_ stream: Stream) {
        stream.watchdog?.cancel()
        stream.nextCheck = nil
        stream.watchdog = Task { [weak self, weak stream] in
            while let stream, !stream.finished, !Task.isCancelled {
                let deadline = min(stream.deadline, stream.writeDeadline ?? stream.deadline)
                if deadline <= .now { self?.finish(stream); return }
                stream.nextCheck = deadline
                do { try await Task.sleep(until: deadline, clock: .continuous) }
                catch { return }
            }
        }
    }

    private func stop(_ stream: Stream) {
        outstanding -= stream.bytes
        stream.bytes = 0
        stream.cancel()
    }

    private func remove(_ stream: Stream) {
        stop(stream)
        streams.removeValue(forKey: stream.id)
    }

    private func finish(_ stream: Stream) {
        guard !stream.finished else { return }
        stop(stream)
        // Reserve the slot through the final send. Remote close never echoes a close.
        stream.pump = Task { [weak self, weak stream] in
            guard let self, let stream, !Task.isCancelled else { return }
            do {
                try await self.send(stream.ready ? Self.frame("close", stream.id)
                                    : Self.frame("open_result", stream.id, ok: false))
            } catch {
                if !Task.isCancelled { self.close() }
            }
            if self.streams[stream.id] === stream { self.streams.removeValue(forKey: stream.id) }
        }
    }

    private static func frame(_ type: String, _ id: String, ok: Bool? = nil, data: Data? = nil) throws -> String {
        var fields: [String: Any] = ["type": type, "streamId": id]
        fields["ok"] = ok
        fields["data"] = data?.base64EncodedString()
        return String(decoding: try JSONSerialization.data(withJSONObject: fields, options: .withoutEscapingSlashes),
                      as: UTF8.self)
    }
}
