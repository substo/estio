import Foundation

// Every HTTP request in this test terminates here. No credentials enter the Keychain.
private final class PairingFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        precondition(url.path == "/api/sms-relay/gateway/pair" && request.httpMethod == "POST")
        let data: Data
        if let body = request.httpBody {
            data = body
        } else {
            let stream = request.httpBodyStream!
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 4096)
            let count = stream.read(&buffer, maxLength: buffer.count)
            precondition(count > 0)
            data = Data(buffer.prefix(count))
        }
        let payload = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
        precondition(payload["capabilities"] as? [String] == ["interactive_sms"])
        precondition(payload["platform"] as? String == "ios")
        let code = payload["pair_code"] as! String
        precondition(["APPROVE", "MISMATCH"].contains(code))
        let capability = code == "APPROVE" ? "interactive_sms" : "ios_carrier_sms"
        let reply = #"{"device_api_token":"test","device_id":"test","location_id":"test","capabilities":["\#(capability)"]}"#
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client!.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client!.urlProtocol(self, didLoad: Data(reply.utf8))
        client!.urlProtocolDidFinishLoading(self)
    }
}

@main
struct ApprovalOnlyTests {
    static func main() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [PairingFixture.self]
        let api = APIService(configuration: config)
        let response = try await api.pair(baseURL: Persistence.origin, pairCode: " approve ", label: "test")
        precondition(response.validates(.interactive))
        do {
            _ = try await api.pair(baseURL: Persistence.origin, pairCode: "MISMATCH", label: "test")
            fatalError("Accepted a carrier grant in approval mode")
        } catch APIError.invalidResponse {}
        do {
            _ = try await api.pair(baseURL: Persistence.origin, pairCode: "BLOCK", label: "test", mode: .carrier)
            fatalError("Requested a carrier grant")
        } catch APIError.invalidResponse {}
        let store = CarrierStore()
        store.start()
        store.refresh()
        precondition(!store.ready && store.lineID == nil && store.messages.isEmpty)
        do {
            try await store.send(to: "+12025550101", body: "test", id: 1)
            fatalError("Allowed direct submission")
        } catch APIError.unauthorized {}
        print("PASS: approval pairing, grant mismatch, carrier pairing and direct send blocked")
    }
}
