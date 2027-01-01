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
}

struct PairingRequest: Encodable {
    let pairCode: String
    let deviceLabel: String
    let platform = "ios"
    let appVersion: String
    let capabilities: [SMSMode]

    enum CodingKeys: String, CodingKey {
        case pairCode = "pair_code"
        case deviceLabel = "device_label"
        case platform
        case appVersion = "app_version"
        case capabilities
    }
}

struct PairingResponse: Codable {
    let deviceApiToken: String
    let deviceId: String
    let locationId: String
    let capabilities: [SMSMode]
    let carrierLine: String?
    let carrierPeer: String?

    enum CodingKeys: String, CodingKey {
        case deviceApiToken = "device_api_token"
        case deviceId = "device_id"
        case locationId = "location_id"
        case capabilities
        case carrierLine = "carrier_line"
        case carrierPeer = "carrier_peer"
    }

    func validates(_ mode: SMSMode) -> Bool {
        guard capabilities == [mode], !deviceId.isEmpty, !locationId.isEmpty,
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
