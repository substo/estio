import Foundation

@MainActor
protocol TunnelSocket: AnyObject {
    func receive() async throws -> String
    func send(_ text: String) async throws
    func close()
}

private final class TunnelRedirectPolicy: NSObject, URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                                willPerformHTTPRedirection response: HTTPURLResponse,
                                newRequest request: URLRequest,
                                completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// One short-lived gateway grant authenticates exactly one WebSocket.
@MainActor
final class GatewaySocket: TunnelSocket {
    private let session: URLSession
    private let task: URLSessionWebSocketTask
    private var closed = false
    private var pendingBytes = 0

    init(grant: (url: URL, token: String)) {
        let config = URLSessionConfiguration.ephemeral
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.urlCache = nil
        session = URLSession(configuration: config, delegate: TunnelRedirectPolicy(), delegateQueue: nil)
        var request = URLRequest(url: grant.url, timeoutInterval: 70)
        request.setValue("Bearer \(grant.token)", forHTTPHeaderField: "Authorization")
        task = session.webSocketTask(with: request)
        task.maximumMessageSize = 512 * 1024
        task.resume()
    }

    func receive() async throws -> String {
        guard !closed, case .string(let text) = try await task.receive(), !closed else {
            throw URLError(.badServerResponse)
        }
        return text
    }

    func send(_ text: String) async throws {
        let count = text.utf8.count
        guard !closed, count <= 512 * 1024, pendingBytes + count <= 4 * 1024 * 1024 else {
            close()
            throw URLError(.dataLengthExceedsMaximum)
        }
        pendingBytes += count
        defer { pendingBytes -= count }
        do {
            try await task.send(.string(text))
        } catch {
            close()
            throw error
        }
    }

    func close() {
        guard !closed else { return }
        closed = true
        task.cancel(with: .goingAway, reason: nil)
        session.invalidateAndCancel()
    }
}
