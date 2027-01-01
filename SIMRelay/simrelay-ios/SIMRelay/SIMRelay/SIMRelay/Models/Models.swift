import Foundation

struct Job: Codable, Identifiable {
    let id: String
    let to: String
    let body: String
    let conversationId: String
    let messageId: String
    var attemptID: String? = nil
    var expiresAtMS: Int64? = nil

    enum CodingKeys: String, CodingKey {
        case id = "job_id"
        case to, body
        case conversationId = "conversation_id"
        case messageId = "message_id"
        case attemptID = "attempt_id"
        case expiresAtMS = "expires_at_ms"
    }
}

enum SMSMode: String, Codable {
    case interactive = "interactive_sms"
    case carrier = "ios_carrier_sms"

    func capabilities(tunnel: Bool) -> [String] {
        tunnel ? [rawValue, "whatsapp_egress"] : [rawValue]
    }
}

struct PairingRequest: Encodable {
    let pairCode: String
    let deviceLabel: String
    let platform = "ios"
    let appVersion: String
    let capabilities: [String]
    let tunnelPublicKey: String?

    enum CodingKeys: String, CodingKey {
        case pairCode = "pair_code"
        case deviceLabel = "device_label"
        case platform
        case appVersion = "app_version"
        case capabilities
        case tunnelPublicKey = "tunnel_public_key"
    }
}

struct PairingResponse: Codable {
    let deviceApiToken: String
    let deviceId: String
    let locationId: String
    let capabilities: [String]
    let tunnelEnabled: Bool?
    let carrierLine: String?
    let carrierPeer: String?

    enum CodingKeys: String, CodingKey {
        case deviceApiToken = "device_api_token"
        case deviceId = "device_id"
        case locationId = "location_id"
        case capabilities
        case tunnelEnabled = "tunnel_enabled"
        case carrierLine = "carrier_line"
        case carrierPeer = "carrier_peer"
    }

    func validates(_ mode: SMSMode, tunnel: Bool = false) -> Bool {
        guard capabilities == mode.capabilities(tunnel: tunnel), (tunnelEnabled ?? false) == tunnel,
              !deviceId.isEmpty, !locationId.isEmpty,
              !deviceApiToken.isEmpty, deviceApiToken.wholeMatch(of: #/[a-zA-Z0-9._-]+/#) != nil else { return false }
        switch mode {
        case .interactive:
            return carrierLine == nil && carrierPeer == nil
        case .carrier:
            guard let carrierLine, let carrierPeer, carrierLine != carrierPeer else { return false }
            return [carrierLine, carrierPeer].allSatisfy {
                $0.wholeMatch(of: #/\+[1-9][0-9]{7,14}/#) != nil
            }
        }
    }
}

struct TunnelChallenge: Decodable {
    let challenge: String
    let credentialVersion: Int
    let expiresAt: String
}

struct TunnelGrant: Decodable {
    let tunnelToken: String
    let gatewayUrl: String
    let expiresInSeconds: Int
    let bindingId: String
    let nodeId: String
    let assignmentEpoch: Int

    var endpoint: URL? {
        // Match the canonical gateway URL before Foundation can normalize escapes or dot segments.
        guard expiresInSeconds > 0, assignmentEpoch >= 0, !nodeId.isEmpty, !bindingId.isEmpty,
              tunnelToken.wholeMatch(of: #/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/#) != nil,
              gatewayUrl.wholeMatch(of: #/wss://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*estio\.co(?::443)?/device-tunnel/?/#) != nil,
              let base = URL(string: gatewayUrl), let host = base.host, host.count <= 253 else { return nil }
        return base.appending(path: "v1/device")
    }
}

struct JobResult: Encodable {
    let jobId: String
    let result: String
    let errorMessage: String?
    let attemptID: String?

    enum CodingKeys: String, CodingKey {
        case jobId = "job_id"
        case result
        case errorMessage = "error_message"
        case attemptID = "attempt_id"
    }
}

struct JobConfirmation: Encodable {
    let jobID: String
    let attemptID: String

    enum CodingKeys: String, CodingKey {
        case jobID = "job_id"
        case attemptID = "attempt_id"
    }
}

struct InboundSMS: Encodable {
    let eventID: UUID
    let from: String
    let to: String
    let body: String
    let receivedAtMS: Int64

    enum CodingKeys: String, CodingKey {
        case eventID = "event_id"
        case from, to, body
        case receivedAtMS = "received_at_ms"
    }
}

struct GatewayAcknowledgement: Decodable {
    let status: String
}

struct UnpairResponse: Decodable {
    let success: Bool
}
