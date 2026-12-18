import { z } from "zod";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { actions, type Issue } from "../../lib/platform-health/report";
import { delivery } from "../../lib/platform-health/evidence";
import { folder } from "../../lib/platform-health/state";
import { save } from "../../lib/platform-backups/state";

export const signal = z.object({
  at: z.number().int().positive(),
  issues: z.array(z.custom<Issue>((k) => typeof k === "string" && Object.hasOwn(actions, k))).max(32),
});
export function channel() {
  const account = z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .parse(process.env.HEALTH_R2_ACCOUNT);
  const Bucket = z
    .string()
    .regex(/^[a-z0-9-]{3,63}$/)
    .parse(process.env.HEALTH_R2_BUCKET);
  if (Bucket === process.env.STUDIO_R2_BUCKET_NAME) throw Error();
  const client = new S3Client({
    endpoint: "https://" + account + ".r2.cloudflarestorage.com",
    region: "auto",
    forcePathStyle: true,
    maxAttempts: 1,
    credentials: {
      accessKeyId: z.string().min(1).parse(process.env.HEALTH_R2_ACCESS),
      secretAccessKey: z.string().min(1).parse(process.env.HEALTH_R2_SECRET),
    },
  });
  return {
    close: () => client.destroy(),
    async put(Key: "host.json" | "watcher.json", data: unknown) {
      await client.send(
        new PutObjectCommand({ Bucket, Key, Body: JSON.stringify(data), CacheControl: "no-store" }),
        { abortSignal: AbortSignal.timeout(6000) },
      );
    },
    async get(Key: "host.json" | "watcher.json") {
      const r = await client.send(new GetObjectCommand({ Bucket, Key }), {
        abortSignal: AbortSignal.timeout(6000),
      });
      if (!r.Body || !("destroy" in r.Body)) throw Error();
      if (!r.ContentLength || r.ContentLength > 4096) {
        r.Body.destroy();
        throw Error();
      }
      return JSON.parse(await r.Body.transformToString());
    },
  };
}
export async function publish(at: number, issues: Issue[]) {
  if (process.env.HEALTH_WATCHER !== "approved") return;
  const store = channel();
  try {
    await store.put("host.json", signal.parse({ at, issues }));
    await save("watcher.json", delivery.parse(await store.get("watcher.json")), folder);
  } finally {
    store.close();
  }
}
