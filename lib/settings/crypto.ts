import crypto from "crypto";
import { getSettingsKeyById, getSettingsPrimaryKey, getSettingsPrimaryKeyId } from "./keyring";
import { kmsClient } from "../crypto/kms-client";

export type SettingsScope = "LOCATION" | "USER";

export type SecretCiphertext = {
    ciphertext: string;
    iv: string;
    authTag: string;
    alg: "AES-256-GCM";
    keyId: string;
    encryptedDek?: string | null;
    encryptedAt: Date;
};

type SecretParams = {
    scopeType: SettingsScope;
    scopeId: string;
    domain: string;
    secretKey: string;
};

type EncryptSecretParams = SecretParams & {
    plaintext: string;
};

type DecryptSecretParams = SecretParams & {
    ciphertext: string;
    iv: string;
    authTag: string;
    keyId: string;
    encryptedDek?: string | null;
};

/**
 * The stored DEK was wrapped by a KMS key that is not the configured one
 * (e.g. after moving KMS to another project). The value cannot be recovered
 * and the credential must be entered again. Transient or auth failures
 * (UNAUTHENTICATED, PERMISSION_DENIED, network) are NOT this error.
 */
export class UndecryptableSettingsSecretError extends Error {
    constructor(message = "Stored secret was encrypted with a different KMS key and must be entered again.") {
        super(message);
        this.name = "UndecryptableSettingsSecretError";
    }
}

// gRPC INVALID_ARGUMENT (3): ciphertext is not valid for this key; NOT_FOUND (5): key/version missing.
const KMS_WRONG_KEY_CODES = new Set([3, 5]);

export function isKmsWrongKeyError(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === "number" && KMS_WRONG_KEY_CODES.has(code);
}

function toAad({ scopeType, scopeId, domain, secretKey }: SecretParams): Buffer {
    return Buffer.from(`${scopeType}:${scopeId}:${domain}:${secretKey}`, "utf8");
}

export async function encryptSettingsSecretValue(params: EncryptSecretParams): Promise<SecretCiphertext> {
    const keyId = getSettingsPrimaryKeyId();
    let key = getSettingsPrimaryKey();
    let encryptedDek: string | null = null;
    let isKms = false;

    if (process.env.GCP_KMS_KEY_PATH) {
        const kmsRes = await kmsClient.generateDataKey();
        if (kmsRes) {
            // Because we pass a buffer into createCipheriv, we must ensure it is duplicated 
            // from the buffer pool so we can safely overwrite it without corrupting the return.
            key = Buffer.from(kmsRes.plaintextDek);
            encryptedDek = kmsRes.encryptedDek;
            isKms = true;
        }
    }

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(toAad(params));

    const encrypted = Buffer.concat([
        cipher.update(params.plaintext, "utf8"),
        cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    // Zero out the Data Encryption Key immediately from heap before GC
    if (isKms && key) {
        key.fill(0);
    }

    return {
        ciphertext: encrypted.toString("base64"),
        iv: iv.toString("base64"),
        authTag: authTag.toString("base64"),
        alg: "AES-256-GCM",
        keyId,
        encryptedDek,
        encryptedAt: new Date(),
    };
}

export async function decryptSettingsSecretValue(params: DecryptSecretParams): Promise<string> {
    let key: Buffer;
    let isKms = false;

    if (params.encryptedDek && process.env.GCP_KMS_KEY_PATH) {
        let plainDek: Buffer | null;
        try {
            plainDek = await kmsClient.decryptDataKey(params.encryptedDek);
        } catch (error) {
            if (isKmsWrongKeyError(error)) throw new UndecryptableSettingsSecretError();
            throw error;
        }
        if (plainDek) {
            key = Buffer.from(plainDek); // Copy into new buffer to safely zero
            isKms = true;
        } else {
            throw new Error("Failed to decrypt DEK via Google Cloud KMS.");
        }
    } else {
        key = getSettingsKeyById(params.keyId);
    }

    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        key,
        Buffer.from(params.iv, "base64")
    );
    decipher.setAAD(toAad(params));
    decipher.setAuthTag(Buffer.from(params.authTag, "base64"));

    const decrypted = Buffer.concat([
        decipher.update(Buffer.from(params.ciphertext, "base64")),
        decipher.final(),
    ]);

    // Zero out the Data Encryption Key immediately 
    if (isKms && key) {
        key.fill(0);
    }

    return decrypted.toString("utf8");
}

export async function reEncryptSettingsSecretValue(
    params: DecryptSecretParams
): Promise<SecretCiphertext> {
    const plaintext = await decryptSettingsSecretValue(params);
    return await encryptSettingsSecretValue({
        scopeType: params.scopeType,
        scopeId: params.scopeId,
        domain: params.domain,
        secretKey: params.secretKey,
        plaintext,
    });
}

/**
 * Proves that the configured settings key can encrypt and decrypt before a
 * user enters an external authorization flow. This catches missing KMS IAM,
 * disabled/missing keys, and invalid local keyring configuration early.
 */
export async function verifySettingsEncryptionReady(): Promise<void> {
    if (!process.env.GCP_KMS_KEY_PATH) {
        getSettingsPrimaryKey();
        return;
    }

    const generated = await kmsClient.generateDataKey();
    if (!generated) {
        throw new Error("Settings KMS is configured but did not return an encrypted data key.");
    }

    let decrypted: Buffer | null = null;
    try {
        decrypted = await kmsClient.decryptDataKey(generated.encryptedDek);
        if (!decrypted || !crypto.timingSafeEqual(generated.plaintextDek, decrypted)) {
            throw new Error("Settings KMS encryption preflight failed.");
        }
    } finally {
        generated.plaintextDek.fill(0);
        decrypted?.fill(0);
    }
}
