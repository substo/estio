import { decryptSettingsSecretValue, verifySettingsEncryptionReady } from "../../lib/settings/crypto";
import { normalizeAndValidateKmsKeyPath } from "../../lib/crypto/kms-client";

async function verifySavedSettings(): Promise<void> {
    // Use Prisma directly so the probe never logs a connection string or row metadata.
    const { PrismaClient } = await import("@prisma/client");
    const db = new PrismaClient();
    try {
        const rows = await db.settingsSecret.findMany({
            select: {
                scopeType: true,
                scopeId: true,
                domain: true,
                secretKey: true,
                ciphertext: true,
                iv: true,
                authTag: true,
                keyId: true,
                encryptedDek: true,
            },
        });
        let readable = 0;
        for (const row of rows) {
            try {
                await decryptSettingsSecretValue(row);
                readable++;
            } catch {
                // Report aggregate counts without secret values or identifiers.
            }
        }
        console.log(`[settings/kms-preflight] Saved settings secrets readable: ${readable}/${rows.length}.`);
        if (readable !== rows.length) throw new Error("Some saved settings secrets could not be decrypted.");
    } catch {
        throw new Error("Saved settings secret verification failed.");
    } finally {
        await db.$disconnect();
    }
}

async function main() {
    const keyPath = normalizeAndValidateKmsKeyPath(process.env.GCP_KMS_KEY_PATH);
    await verifySettingsEncryptionReady();
    console.log(keyPath
        ? `[settings/kms-preflight] KMS encrypt/decrypt verified for ${keyPath}.`
        : "[settings/kms-preflight] Local settings keyring verified.");
    if (process.argv.includes("--verify-saved")) await verifySavedSettings();
}

main().catch((error) => {
    console.error(
        "[settings/kms-preflight] Secure settings storage is unavailable:",
        error instanceof Error ? error.message : error
    );
    process.exitCode = 1;
});
