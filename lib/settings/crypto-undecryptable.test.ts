import test from "node:test";
import assert from "node:assert/strict";

process.env.GCP_KMS_KEY_PATH = "projects/p/locations/global/keyRings/r/cryptoKeys/k";

async function load() {
    const crypto = await import("./crypto");
    const { kmsClient } = await import("../crypto/kms-client");
    return { crypto, kmsClient };
}

const params = {
    scopeType: "LOCATION" as const,
    scopeId: "loc",
    domain: "location.ai",
    secretKey: "openai_api_key",
    ciphertext: "AAAA",
    iv: "AAAAAAAAAAAAAAAA",
    authTag: "AAAAAAAAAAAAAAAAAAAAAA==",
    keyId: "k1",
    encryptedDek: "AAAA",
};

test("wrong-key KMS errors are classified; auth and network errors are not", async () => {
    const { crypto } = await load();
    assert.equal(crypto.isKmsWrongKeyError({ code: 3 }), true);
    assert.equal(crypto.isKmsWrongKeyError({ code: 5 }), true);
    assert.equal(crypto.isKmsWrongKeyError({ code: 16 }), false); // UNAUTHENTICATED
    assert.equal(crypto.isKmsWrongKeyError({ code: 7 }), false); // PERMISSION_DENIED
    assert.equal(crypto.isKmsWrongKeyError({ code: 14 }), false); // UNAVAILABLE
    assert.equal(crypto.isKmsWrongKeyError(new Error("boom")), false);
});

test("decrypt of a DEK wrapped by another KMS key raises UndecryptableSettingsSecretError", async () => {
    const { crypto, kmsClient } = await load();
    const original = kmsClient.decryptDataKey;
    kmsClient.decryptDataKey = async () => {
        throw Object.assign(new Error("3 INVALID_ARGUMENT: Decryption failed"), { code: 3 });
    };
    try {
        await assert.rejects(
            () => crypto.decryptSettingsSecretValue(params),
            crypto.UndecryptableSettingsSecretError
        );
    } finally {
        kmsClient.decryptDataKey = original;
    }
});

test("decrypt keeps surfacing UNAUTHENTICATED instead of treating the secret as missing", async () => {
    const { crypto, kmsClient } = await load();
    const original = kmsClient.decryptDataKey;
    kmsClient.decryptDataKey = async () => {
        throw Object.assign(new Error("16 UNAUTHENTICATED"), { code: 16 });
    };
    try {
        await assert.rejects(() => crypto.decryptSettingsSecretValue(params), /UNAUTHENTICATED/);
    } finally {
        kmsClient.decryptDataKey = original;
    }
});
