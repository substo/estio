import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { addAbortSignal } from "node:stream";
import { finished } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const prefix = "postgres-backups/estio/";
const maxBytes = 4 * 1024 ** 3;
const transferTimeoutMs = 30 * 60 * 1000;

async function digest(stream, expectedBytes) {
  let bytes = 0;
  const hash = createHash("sha256");
  for await (const chunk of stream) {
    bytes += chunk.byteLength;
    if (bytes > expectedBytes) throw new IntegrityError();
    hash.update(chunk);
  }
  if (bytes !== expectedBytes) throw new IntegrityError();
  return hash.digest("hex");
}

class IntegrityError extends Error {}

async function retry(stage, operation, log, wait) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await operation(AbortSignal.timeout(transferTimeoutMs));
    } catch (error) {
      // Report only numeric service status. SDK errors can include request details.
      const status = error?.$metadata?.httpStatusCode;
      const permanent = error instanceof IntegrityError || [400, 401, 403, 413].includes(status);
      log(`${stage} attempt ${attempt}/3 failed${Number.isInteger(status) ? ` (HTTP ${status})` : ""}${error instanceof IntegrityError ? " (ciphertext integrity mismatch)" : ""}`);
      if (permanent || attempt === 3) throw new Error(`${stage} failed`);
      await wait(1000 * 2 ** (attempt - 1));
    }
  }
}

export async function uploadBackup({ client, bucket, file, kind, log = console.error, wait = sleep }) {
  if (!["scheduled", "manual"].includes(kind)) throw new Error("Invalid backup kind");
  const info = await stat(file);
  const size = info.size;
  if (!info.isFile() || size < 1 || size > maxBytes) throw new Error("Ciphertext must be a regular file of 1 byte to 4 GiB");

  const now = new Date();
  const key = `${prefix}${kind}/${now.toISOString().slice(0, 10)}/${now.toISOString().replaceAll(":", "")}-${randomUUID()}.tar.age`;
  const sha256 = await digest(createReadStream(file), size);
  const object = { Bucket: bucket, Key: key };

  log(`Uploading ${key}`);
  await retry("R2 PUT", async (signal) => {
    const body = createReadStream(file, { signal });
    const closed = finished(body, { cleanup: true }).catch(() => {});
    try {
      await client.send(new PutObjectCommand({
        ...object, Body: body, ContentLength: size, ContentType: "application/octet-stream", IfNoneMatch: "*",
      }), { abortSignal: signal });
    } catch (error) {
      // A retry can find the object if the previous PUT completed before its reply was lost.
      if (error?.$metadata?.httpStatusCode !== 412) throw error;
    } finally {
      body.destroy();
      await closed;
    }
  }, log, wait);

  await retry("R2 GET verification", async (signal) => {
    const { Body } = await client.send(new GetObjectCommand(object), { abortSignal: signal });
    if (!Body) throw new Error("Missing response body");
    if (await digest(addAbortSignal(signal, Body), size) !== sha256) throw new IntegrityError();
  }, log, wait);

  return { key, sha256, bytes: size, verifiedAt: new Date().toISOString() };
}

function readConfig() {
  const env = process.env;
  const account = env.STUDIO_R2_ACCOUNT_ID?.trim();
  const defaultEndpoint = /^[a-f0-9]{32}$/.test(account ?? "") ? `https://${account}.r2.cloudflarestorage.com` : "";
  const endpoint = new URL(env.STUDIO_R2_ENDPOINT?.trim() || defaultEndpoint);
  const bucket = env.STUDIO_R2_BUCKET_NAME?.trim();
  const accessKeyId = env.STUDIO_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.STUDIO_R2_SECRET_ACCESS_KEY?.trim();
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      !bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey) {
    throw new Error("Invalid Studio R2 configuration");
  }
  return { bucket, endpoint: endpoint.href, credentials: { accessKeyId, secretAccessKey } };
}

async function main() {
  let config;
  try {
    config = readConfig();
  } catch {
    console.error("Could not read the Studio R2 configuration from the live release.");
    process.exitCode = 1;
    return;
  }
  const client = new S3Client({
    region: "auto", endpoint: config.endpoint, credentials: config.credentials, forcePathStyle: true,
    maxAttempts: 1, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
  try {
    const [kind, file] = process.argv.slice(2);
    console.log(JSON.stringify(await uploadBackup({ client, bucket: config.bucket, file, kind })));
  } catch {
    console.error("Backup upload or verification failed. Check this run's log.");
    process.exitCode = 1;
  } finally {
    client.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
