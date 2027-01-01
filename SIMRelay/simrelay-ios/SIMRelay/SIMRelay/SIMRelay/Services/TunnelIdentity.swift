import CryptoKit
import Foundation

struct TunnelIdentity {
    private let key: P256.Signing.PrivateKey

    init() {
        key = P256.Signing.PrivateKey()
    }

    init(keychainData: Data) throws {
        key = try P256.Signing.PrivateKey(rawRepresentation: keychainData)
    }

    var keychainData: Data { key.rawRepresentation }
    var publicKey: String { key.publicKey.derRepresentation.base64EncodedString() }

    func sign(_ challenge: String) throws -> String {
        // The gateway verifies SHA256withECDSA over the literal UTF-8 challenge.
        try key.signature(for: Data(challenge.utf8)).derRepresentation.base64EncodedString()
    }
}
