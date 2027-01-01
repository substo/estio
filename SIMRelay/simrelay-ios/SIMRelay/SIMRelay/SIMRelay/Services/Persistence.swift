import Foundation
import Security

final class Persistence {
    static let shared = Persistence()
    static let origin = "https://estio.co"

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

        var isCarrier: Bool { lineID != nil }
    }

    private struct Pairing: Codable {
        let response: PairingResponse
        let lineID: String?

        var credentials: Credentials? {
            #if SIMRELAY_APPROVAL_ONLY
            guard lineID == nil else { return nil }
            #endif
            guard lineID?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != true,
                  response.validates(lineID == nil ? .interactive : .carrier) else { return nil }
            return Credentials(token: response.deviceApiToken, deviceID: response.deviceId,
                               carrierLine: response.carrierLine, carrierPeer: response.carrierPeer,
                               lineID: lineID)
        }
    }

    private let baseURLKey = "simrelay_base_url"
    private let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "co.estio.simrelay",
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
        if let pairing = try? JSONDecoder().decode(Pairing.self, from: data) {
            return pairing.credentials
        }
        // Earlier versions stored only the device JWT. Never infer carrier consent from it.
        guard let token = String(data: data, encoding: .utf8),
              token.wholeMatch(of: #/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/#) != nil
        else { return nil }
        return Credentials(token: token, deviceID: nil, carrierLine: nil, carrierPeer: nil, lineID: nil)
    }

    var deviceToken: String? { credentials?.token }
    var deviceID: String? { credentials?.deviceID }
    var carrierLine: String? { credentials?.carrierLine }
    var carrierPeer: String? { credentials?.carrierPeer }
    var lineID: String? { credentials?.lineID }
    var isCarrier: Bool { credentials?.isCarrier == true }
    var isPaired: Bool { credentials != nil }

    func save(_ response: PairingResponse, lineID: String?) throws {
        let pairing = Pairing(response: response, lineID: lineID)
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
