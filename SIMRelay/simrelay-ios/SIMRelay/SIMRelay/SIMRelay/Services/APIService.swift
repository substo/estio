import Foundation

enum APIError: LocalizedError {
    case invalidURL
    case missingCredentials
    case unauthorized
    case invalidResponse
    case storage
    case serverError(Int)

    var errorDescription: String? {
        switch self {
        case .invalidURL: return "Use \(Persistence.origin) to pair this iPhone."
        case .missingCredentials: return "This iPhone is not paired with \(RelayEdition.name)."
        case .unauthorized: return "\(RelayEdition.name) no longer accepts this pairing. Pair this iPhone again."
        case .invalidResponse: return "\(RelayEdition.name) did not confirm the requested operation."
        case .storage: return "Keychain could not save the pairing. Remove the device in \(RelayEdition.name) and use a new code."
        case .serverError(let status): return "\(RelayEdition.name) rejected the request (HTTP \(status))."
        }
    }
}

private final class RejectRedirects: NSObject, URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                                willPerformHTTPRedirection response: HTTPURLResponse,
                                newRequest request: URLRequest,
                                completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class APIService {
    static let shared = APIService()

    private let session: URLSession
    private let currentCredentials: () -> Persistence.Credentials?
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    init(configuration: URLSessionConfiguration = .ephemeral,
         currentCredentials: @escaping () -> Persistence.Credentials? = { Persistence.shared.credentials }) {
        self.currentCredentials = currentCredentials
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.httpCookieStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration, delegate: RejectRedirects(), delegateQueue: nil)
    }

    private func credentials() throws -> Persistence.Credentials {
        guard let credentials = currentCredentials() else { throw APIError.missingCredentials }
        return credentials
    }

    private enum Endpoint {
        case sms(String)
        case tunnelToken

        var path: String {
            switch self {
            case .sms(let name): return "/api/sms-relay/gateway/" + name
            case .tunnelToken: return "/api/device-relay/v1/tunnel-token"
            }
        }
    }

    private func send<Response: Decodable>(_ endpoint: Endpoint, credentials: Persistence.Credentials? = nil,
                                           body: Data? = nil, carrierPoll: Bool = false) async throws -> Response {
        guard let url = URL(string: Persistence.origin + endpoint.path) else {
            throw APIError.invalidURL
        }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let credentials {
            request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
        }
        if carrierPoll {
            request.setValue("carrier", forHTTPHeaderField: "x-relay-mode")
        }
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let (data, response) = try await session.data(for: request)
        // A late response, including a 401, must never act on a replacement pairing.
        if let credentials, currentCredentials()?.token != credentials.token { throw CancellationError() }
        guard let http = response as? HTTPURLResponse, http.url == url else { throw APIError.invalidResponse }
        if http.statusCode == 401 { throw APIError.unauthorized }
        guard (200..<300).contains(http.statusCode) else { throw APIError.serverError(http.statusCode) }
        guard let decoded = try? decoder.decode(Response.self, from: data) else { throw APIError.invalidResponse }
        return decoded
    }

    func pair(baseURL: String, pairCode: String, label: String, mode: SMSMode = .interactive,
              tunnelIdentity: TunnelIdentity? = nil) async throws -> PairingResponse {
        #if SIMRELAY_APPROVAL_ONLY
        guard mode == .interactive else { throw APIError.invalidResponse }
        #endif
        guard Persistence.accepts(baseURL) else { throw APIError.invalidURL }
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let request = PairingRequest(pairCode: pairCode.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(),
                                     deviceLabel: label, appVersion: version,
                                     capabilities: mode.capabilities(tunnel: tunnelIdentity != nil),
                                     tunnelPublicKey: tunnelIdentity?.publicKey)
        let response: PairingResponse = try await send(.sms("pair"), body: encoder.encode(request))
        guard response.validates(mode, tunnel: tunnelIdentity != nil) else { throw APIError.invalidResponse }
        return response
    }

    func tunnelGrant() async throws -> (url: URL, token: String) {
        let account = try credentials()
        guard let identity = account.tunnelIdentity else { throw APIError.missingCredentials }
        let reply: TunnelChallenge = try await send(.tunnelToken, credentials: account,
                                                   body: encoder.encode(["action": "challenge"]))
        guard reply.challenge.wholeMatch(of: #/[a-zA-Z0-9_-]{43}/#) != nil,
              reply.credentialVersion > 0 else { throw APIError.invalidResponse }
        try Task.checkCancellation()
        let exchange = ["action": "exchange", "challenge": reply.challenge,
                        "signature": try identity.sign(reply.challenge)]
        let grant: TunnelGrant = try await send(.tunnelToken, credentials: account, body: encoder.encode(exchange))
        try Task.checkCancellation()
        guard let url = grant.endpoint else { throw APIError.invalidResponse }
        return (url, grant.tunnelToken)
    }

    func fetchJobs() async throws -> [Job] {
        let account = try credentials()
        let jobs: [Job] = try await send(.sms("jobs?limit=1"), credentials: account, carrierPoll: account.isCarrier)
        guard jobs.count <= 1 else { throw APIError.invalidResponse }
        if let job = jobs.first {
            guard !job.id.isEmpty, !job.to.isEmpty, !job.body.isEmpty else { throw APIError.invalidResponse }
            if account.isCarrier {
                guard job.to == account.carrierPeer, job.attemptID?.isEmpty == false,
                      job.expiresAtMS != nil else { throw APIError.invalidResponse }
            } else if job.attemptID != nil || job.expiresAtMS != nil {
                throw APIError.invalidResponse
            }
        }
        return jobs
    }

    private func post(_ path: String, credentials: Persistence.Credentials, body: Data,
                      accepting statuses: [String] = ["ok"]) async throws {
        let reply: GatewayAcknowledgement = try await send(.sms(path), credentials: credentials, body: body)
        guard statuses.contains(reply.status) else { throw APIError.invalidResponse }
    }

    func reportResult(jobId: String, result: String, errorMessage: String? = nil,
                      attemptID: String? = nil) async throws {
        let account = try credentials()
        guard account.isCarrier ? attemptID?.isEmpty == false : attemptID == nil else { throw APIError.invalidResponse }
        let report = JobResult(jobId: jobId, result: result, errorMessage: errorMessage, attemptID: attemptID)
        try await post("job-result", credentials: account, body: encoder.encode(report))
    }

    func validateApproval(_ job: Job) async throws {
        let account = try credentials()
        guard !account.isCarrier, job.attemptID == nil else { throw APIError.invalidResponse }
        try await post("confirm", credentials: account, body: encoder.encode(["job_id": job.id]))
    }

    func confirm(job: Job) async throws {
        let account = try credentials()
        guard account.isCarrier, job.to == account.carrierPeer, let attemptID = job.attemptID,
              !attemptID.isEmpty, let expiry = job.expiresAtMS, expiry > Int64(Date().timeIntervalSince1970 * 1000)
        else { throw APIError.invalidResponse }
        let claim = JobConfirmation(jobID: job.id, attemptID: attemptID)
        try await post("confirm", credentials: account, body: encoder.encode(claim))
    }

    func inbound(eventID: UUID, from: String, to: String, body: String, receivedAt: Date) async throws {
        let account = try credentials()
        guard account.isCarrier, account.carrierPeer == from, account.carrierLine == to else {
            throw APIError.invalidResponse
        }
        let event = InboundSMS(eventID: eventID, from: from, to: to, body: body,
                               receivedAtMS: Int64((receivedAt.timeIntervalSince1970 * 1000).rounded()))
        try await post("inbound", credentials: account, body: encoder.encode(event), accepting: ["created", "duplicate"])
    }

    func unpair() async throws {
        let reply: UnpairResponse = try await send(.sms("unpair"), credentials: credentials(), body: Data("{}".utf8))
        guard reply.success else { throw APIError.invalidResponse }
    }
}
