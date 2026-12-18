import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { prefix, type Stored } from "../../lib/platform-backups/policy";
import { readConfig } from "./storage-config.mjs";

export function storage() {
  const {bucket: Bucket, ...config} = readConfig();
  const client = new S3Client({ ...config, region: "auto", forcePathStyle: true, maxAttempts: 2 });
  return {
    close: () => client.destroy(),
    async get(Key: string, limit: number) {
      const r = await client.send(new GetObjectCommand({Bucket,Key}), {abortSignal:AbortSignal.timeout(90000)});
      if (!r.Body || !("destroy" in r.Body)) throw Error("Missing stream");
      if (!r.ContentLength || r.ContentLength > limit) { r.Body?.destroy(); throw Error("Object unavailable"); }
      return r.Body;
    },
    async put(Key: string, data: unknown) {
      await client.send(new PutObjectCommand({Bucket,Key,Body:JSON.stringify(data),ContentType:"application/json",
        CacheControl:"no-store"}), {abortSignal:AbortSignal.timeout(12000)});
    },
    async list() {
      const rows: Stored[] = [];
      let token: string | undefined;
      for (let page = 0; page < 50; page++) {
        const r = await client.send(new ListObjectsV2Command({Bucket,Prefix:prefix+"scheduled/",ContinuationToken:token}),
          {abortSignal:AbortSignal.timeout(12000)});
        for (const o of r.Contents ?? []) if (o.Key && o.LastModified && o.Size)
          rows.push({key:o.Key,at:o.LastModified.toISOString(),bytes:o.Size});
        if (!r.IsTruncated) return rows;
        if (!r.NextContinuationToken || r.NextContinuationToken === token) break;
        token = r.NextContinuationToken;
      }
      throw Error("Truncated inventory");
    },
  };
}
