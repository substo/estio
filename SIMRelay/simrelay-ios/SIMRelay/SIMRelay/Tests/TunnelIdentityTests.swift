import Foundation

// No network, Keychain, or shared mutable state. A synthetic bearer carries the
// public key from pairing to the independent Node verifier used by this fixture.
private final class TunnelFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    private func pair(_ payload: [String: Any]) -> [String: Any] {
        precondition(request.value(forHTTPHeaderField: "Authorization") == nil)
        precondition(payload["platform"] as? String == "ios")
        let code = payload["pair_code"] as! String
        let mode = code == "CARRIER" ? "ios_carrier_sms" : "interactive_sms"
        let wantsTunnel = code != "UPGRADE" && code != "SMS"
        let capabilities = wantsTunnel ? [mode, "whatsapp_egress"] : [mode]
        precondition(payload["capabilities"] as? [String] == capabilities)
        precondition((payload["tunnel_public_key"] != nil) == wantsTunnel)
        let key = payload["tunnel_public_key"] as? String ?? "none"
        if wantsTunnel {
            precondition(key.count == 124 && Data(base64Encoded: key)?.base64EncodedString() == key)
        }
        let token = key.replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        let enabled = code != "DOWNGRADE" && code != "SMS"
        var result: [String: Any] = [
            "device_api_token": token, "device_id": "phone", "location_id": "location",
            "capabilities": enabled ? [mode, "whatsapp_egress"] : [mode]
        ]
        if code != "MISSING" { result["tunnel_enabled"] = enabled && code != "FALSE" }
        if code == "CARRIER" {
            result["carrier_line"] = "+12025550101"
            result["carrier_peer"] = "+12025550102"
        }
        return result
    }

    override func startLoading() {
        let url = request.url!
        precondition(url.scheme == "https" && url.host == RelayEdition.host && request.httpMethod == "POST")
        let stream = request.httpBody.map { InputStream(data: $0) } ?? request.httpBodyStream!
        stream.open()
        defer { stream.close() }
        let payload = try! JSONSerialization.jsonObject(with: stream) as! [String: Any]
        let reply: [String: Any]
        var status = 200
        if url.path == "/api/sms-relay/gateway/pair" {
            reply = pair(payload)
        } else {
            let fields = payload as! [String: String]
            precondition(url.path == "/api/device-relay/v1/tunnel-token")
            let auth = request.value(forHTTPHeaderField: "Authorization")!
            precondition(auth.hasPrefix("Bearer "))
            let challenge = "abcdefghijklmnopqrstuvwxyz0123456789-ABCDE_"
            if fields == ["action": "challenge"] {
                reply = ["challenge": challenge, "credentialVersion": 1, "expiresAt": "2099-01-01T00:00:00.000Z"]
            } else {
                precondition(fields.count == 3 && fields["action"] == "exchange" && fields["challenge"] == challenge)
                let verifier = Process()
                verifier.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                verifier.arguments = ["node", "-e", """
                    const crypto = require('node:crypto')
                    const [key, challenge, signature] = process.argv.slice(1)
                    const publicKey = crypto.createPublicKey({key: Buffer.from(key, 'base64url'), format:'der', type:'spki'})
                    const ok = publicKey.asymmetricKeyDetails.namedCurve === 'prime256v1' &&
                        crypto.verify('sha256', Buffer.from(challenge, 'utf8'), publicKey, Buffer.from(signature, 'base64'))
                    process.exit(ok ? 0 : 1)
                    """, String(auth.dropFirst(7)), challenge, fields["signature"]!]
                try! verifier.run()
                verifier.waitUntilExit()
                if verifier.terminationStatus != 0 { status = 401 }
                reply = ["gatewayUrl": "wss://node-a.estio.co/device-tunnel", "tunnelToken": "a.b.c",
                         "bindingId": "binding", "nodeId": "node-a", "assignmentEpoch": 1, "expiresInSeconds": 300]
            }
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client!.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client!.urlProtocol(self, didLoad: try! JSONSerialization.data(withJSONObject: reply))
        client!.urlProtocolDidFinishLoading(self)
    }
}

@main
struct TunnelIdentityTests {
    static func main() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [TunnelFixture.self]
        var account: Persistence.Credentials?
        let api = APIService(configuration: configuration) { account }
        let identity = TunnelIdentity()
        let oldRecord = #"{"response":{"device_api_token":"test","device_id":"phone","location_id":"location","capabilities":["interactive_sms"]}}"#
        for old in [oldRecord, "old.device.token"] {
            account = Persistence.decodeCredentials(Data(old.utf8))
            #if SIMRELAY_SUBSTO
            precondition(account == nil)
            #else
            precondition(account != nil && account?.tunnelIdentity == nil && account?.isCarrier == false)
            #endif
            do {
                _ = try await api.tunnelGrant()
                fatalError("Started a tunnel for an old SMS pairing")
            } catch APIError.missingCredentials {}
        }
        let oldCarrier = #"{"response":{"device_api_token":"test","device_id":"phone","location_id":"location","capabilities":["ios_carrier_sms"],"carrier_line":"+12025550101","carrier_peer":"+12025550102"},"lineID":"line"}"#
        let carrier = Persistence.decodeCredentials(Data(oldCarrier.utf8))
        #if SIMRELAY_APPROVAL_ONLY
        precondition(carrier == nil)
        #else
        precondition(carrier?.isCarrier == true && carrier?.tunnelIdentity == nil)
        #endif
        let sms = try await api.pair(baseURL: Persistence.origin, pairCode: "SMS", label: "test")
        precondition(sms.validates(.interactive))
        for code in ["DOWNGRADE", "UPGRADE", "MISSING", "FALSE"] {
            do {
                _ = try await api.pair(baseURL: Persistence.origin, pairCode: code, label: "test",
                                       tunnelIdentity: code == "UPGRADE" ? nil : identity)
                fatalError("Accepted a mismatched grant")
            } catch APIError.invalidResponse {}
        }
        #if SIMRELAY_APPROVAL_ONLY
        let modes: [SMSMode] = [.interactive]
        #else
        let modes: [SMSMode] = [.interactive, .carrier]
        #endif
        for mode in modes {
            let key = TunnelIdentity()
            precondition(key.publicKey != identity.publicKey)
            let response = try await api.pair(baseURL: Persistence.origin,
                                              pairCode: mode == .carrier ? "CARRIER" : "APPROVAL",
                                              label: "test", mode: mode, tunnelIdentity: key)
            let line = mode == .carrier ? "line" : nil
            func restore(_ data: Data?) throws -> Persistence.Credentials? {
                let item = Persistence.Pairing(response: response, lineID: line, tunnelPrivateKey: data)
                return Persistence.decodeCredentials(try JSONEncoder().encode(item))
            }
            let missing = try restore(nil)
            let invalid = try restore(Data([0]))
            precondition(missing == nil && invalid == nil)
            account = try restore(key.keychainData)
            precondition(account?.tunnelIdentity?.publicKey == key.publicKey && account?.isCarrier == (line != nil))
            let grant = try await api.tunnelGrant()
            precondition(grant.url.absoluteString == "wss://node-a.estio.co/device-tunnel/v1/device" && grant.token == "a.b.c")
            // Strip the pairing after the challenge or while the grant is in flight.
            for revokeOnRead in [2, 3] {
                var reads = 0
                let changing = APIService(configuration: configuration) {
                    reads += 1
                    return reads >= revokeOnRead ? nil : account
                }
                do {
                    _ = try await changing.tunnelGrant()
                    fatalError("Used a grant after unpairing")
                } catch is CancellationError {}
            }
            account = try restore(identity.keychainData)
            do {
                _ = try await api.tunnelGrant()
                fatalError("Accepted a signature from a different pairing")
            } catch APIError.unauthorized {}
        }

        func endpoint(_ url: String) -> URL? {
            TunnelGrant(tunnelToken: "a.b.c", gatewayUrl: url, expiresInSeconds: 300,
                        bindingId: "binding", nodeId: "node", assignmentEpoch: 0).endpoint
        }
        precondition(endpoint("wss://estio.co:443/device-tunnel/")?.path == "/device-tunnel/v1/device")
        for bad in ["wss://substo.com/device-tunnel", "wss://node-a.substo.com/device-tunnel",
                    "ws://estio.co/device-tunnel", "wss://fakeestio.co/device-tunnel",
                    "wss://estio.co.invalid/device-tunnel", "wss://user@estio.co/device-tunnel",
                    "wss://estio.co:8443/device-tunnel", "wss://estio.co/device-tunnel?next=x",
                    "wss://estio.co/device-tunnel#test", "wss://estio.co/x/../device-tunnel",
                    "wss://estio.co/%64evice-tunnel", "wss://estio.co/device-tunnel/v1/device"] {
            precondition(endpoint(bad) == nil)
        }
        print("PASS: optional iPhone grants, old records, gateway restrictions and CryptoKit → Node exchange")
    }
}
