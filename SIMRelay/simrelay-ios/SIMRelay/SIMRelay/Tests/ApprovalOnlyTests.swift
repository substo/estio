import Foundation

#if SIMRELAY_SUBSTO
private let expectedName = "Substo"
private let expectedOrigin = "https://substo.com"
private let otherOrigin = "https://estio.co"
private let expectedService = "com.substo.simrelay"
#else
private let expectedName = "Estio"
private let expectedOrigin = "https://estio.co"
private let otherOrigin = "https://substo.com"
private let expectedService = "co.estio.simrelay"
#endif

// Every HTTP request in this test terminates here. No credentials enter the Keychain.
private final class PairingFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let gateway = expectedOrigin + "/api/sms-relay/gateway/"
        if url.absoluteString == gateway + "jobs?limit=1" {
            precondition(request.httpMethod == "GET")
            precondition(request.value(forHTTPHeaderField: "Authorization") == "Bearer test")
            precondition(request.value(forHTTPHeaderField: "x-relay-mode") == nil)
            respond("[]")
            return
        }
        precondition(url.absoluteString == gateway + "pair" && request.httpMethod == "POST")
        precondition(request.value(forHTTPHeaderField: "Authorization") == nil)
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
        respond(reply)
    }

    private func respond(_ reply: String) {
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client!.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client!.urlProtocol(self, didLoad: Data(reply.utf8))
        client!.urlProtocolDidFinishLoading(self)
    }
}

@main
struct ApprovalOnlyTests {
    static func main() async throws {
        precondition(RelayEdition.appName == expectedName && Persistence.origin == expectedOrigin)
        precondition(RelayEdition.keychainService == expectedService)
        precondition(APIError.invalidURL.localizedDescription.contains(expectedOrigin))
        for error in [APIError.unauthorized, .invalidResponse, .storage, .serverError(403), .missingCredentials] {
            precondition(error.localizedDescription.contains(expectedName))
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [PairingFixture.self]
        let api = APIService(configuration: config) { nil }
        for blocked in [otherOrigin, otherOrigin + "/", expectedOrigin + ".invalid", "http://" + RelayEdition.host] {
            do {
                _ = try await api.pair(baseURL: blocked, pairCode: "BLOCK", label: "test")
                fatalError("Allowed a foreign pairing origin")
            } catch APIError.invalidURL {}
        }
        let response = try await api.pair(baseURL: Persistence.origin, pairCode: " approve ", label: "test")
        precondition(response.validates(.interactive))
        var saved = Persistence.Pairing(response: response, lineID: nil, tunnelPrivateKey: nil)
        let data = try JSONEncoder().encode(saved)
        let restored = Persistence.decodeCredentials(data)
        precondition(restored?.isCarrier == false && restored?.tunnelIdentity == nil)
        let freshSession = APIService(configuration: config) { restored }
        let jobs = try await freshSession.fetchJobs()
        precondition(jobs.isEmpty)
        saved.origin = otherOrigin
        let foreign = try JSONEncoder().encode(saved)
        precondition(Persistence.decodeCredentials(foreign) == nil)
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
            try await store.send(to: "+12025550101", body: "test", id: 1, expectedLine: "fixture")
            fatalError("Allowed direct submission")
        } catch APIError.unauthorized {}
        print("PASS: \(expectedName) origin, credential restore, approval polling, carrier access blocked")
    }
}
