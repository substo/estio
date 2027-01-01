import Foundation
import Security

// Both approval apps share the relay protocol. Their account and HTTP origin are fixed at build time.
nonisolated enum RelayEdition {
    #if SIMRELAY_SUBSTO
    #if !SIMRELAY_APPROVAL_ONLY
    #error("Substo requires approval in Messages")
    #endif
    static let name = "Substo"
    static let host = "substo.com"
    static let keychainService = "com.substo.simrelay"
    static let acceptsLegacyPairings = false
    #else
    static let name = "Estio"
    static let host = "estio.co"
    // Preserve the service used by previous Estio builds.
    static let keychainService = "co.estio.simrelay"
    static let acceptsLegacyPairings = true
    #endif

    #if SIMRELAY_APPROVAL_ONLY
    static let appName = name
    #else
    static let appName = "SIMRelay"
    #endif
}

final class Persistence {
    static let shared = Persistence()
    nonisolated static let origin = "https://" + RelayEdition.host

    static func accepts(_ value: String) -> Bool {
        let address = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return address == origin || address == origin + "/"
    }

    struct Credentials {
        let token: String
        let deviceID: String?
        let carrierLine: String?
        let carrierPeer: String?
        let lineID: String?
        let tunnelIdentity: TunnelIdentity?

        var isCarrier: Bool { lineID != nil }
    }

    // Keep consent, the device token and its dedicated key in one device-only
    // Keychain item. Old pairings have no key and cannot start a tunnel.
    struct Pairing: Codable {
        let response: PairingResponse
        let lineID: String?
        let tunnelPrivateKey: Data?
        var origin: String? = Persistence.origin

        var credentials: Credentials? {
            // Only Estio shipped before pairings recorded their origin.
            guard origin == Persistence.origin || (origin == nil && RelayEdition.acceptsLegacyPairings) else { return nil }
            #if SIMRELAY_APPROVAL_ONLY
            guard lineID == nil else { return nil }
            #endif
            guard lineID?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != true,
                  response.validates(lineID == nil ? .interactive : .carrier,
                                     tunnel: tunnelPrivateKey != nil) else { return nil }
            let identity = try? tunnelPrivateKey.map { try TunnelIdentity(keychainData: $0) }
            guard tunnelPrivateKey == nil || identity != nil else { return nil }
            return Credentials(token: response.deviceApiToken, deviceID: response.deviceId,
                               carrierLine: response.carrierLine, carrierPeer: response.carrierPeer,
                               lineID: lineID, tunnelIdentity: identity)
        }
    }

    private let baseURLKey = "simrelay_base_url"
    private let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: RelayEdition.keychainService,
        kSecAttrAccount as String: "device-api-token",
    ]

    // Keep a local marker so a Keychain entry alone cannot reconnect after app removal.
    var baseURL: String? {
        guard let value = UserDefaults.standard.string(forKey: baseURLKey), Self.accepts(value) else { return nil }
        return Self.origin
    }

    private func read() -> Data? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess else { return nil }
        return item as? Data
    }

    var credentials: Credentials? {
        guard baseURL != nil, let data = read() else { return nil }
        return Self.decodeCredentials(data)
    }

    static func decodeCredentials(_ data: Data) -> Credentials? {
        if let pairing = try? JSONDecoder().decode(Pairing.self, from: data) {
            return pairing.credentials
        }
        // Earlier versions stored only the device JWT. Never infer carrier consent from it.
        guard RelayEdition.acceptsLegacyPairings, let token = String(data: data, encoding: .utf8),
              token.wholeMatch(of: #/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/#) != nil
        else { return nil }
        return Credentials(token: token, deviceID: nil, carrierLine: nil, carrierPeer: nil, lineID: nil, tunnelIdentity: nil)
    }

    var deviceToken: String? { credentials?.token }
    var deviceID: String? { credentials?.deviceID }
    var carrierLine: String? { credentials?.carrierLine }
    var carrierPeer: String? { credentials?.carrierPeer }
    var lineID: String? { credentials?.lineID }
    var isCarrier: Bool { credentials?.isCarrier == true }
    var tunnelEnabled: Bool { credentials?.tunnelIdentity != nil }
    var isPaired: Bool { credentials != nil }

    func save(_ response: PairingResponse, lineID: String?, tunnelIdentity: TunnelIdentity? = nil) throws {
        let pairing = Pairing(response: response, lineID: lineID, tunnelPrivateKey: tunnelIdentity?.keychainData)
        guard pairing.credentials != nil, !isPaired else { throw APIError.invalidResponse }
        let data = try JSONEncoder().encode(pairing)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let item = query.merging(attributes) { _, value in value }
        var status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        }
        guard status == errSecSuccess else { throw APIError.storage }
        guard read() == data else {
            clear()
            throw APIError.storage
        }
        UserDefaults.standard.set(Self.origin, forKey: baseURLKey)
    }

    @discardableResult
    func clear() -> Bool {
        UserDefaults.standard.removeObject(forKey: baseURLKey)
        let status = SecItemDelete(query as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }
}
