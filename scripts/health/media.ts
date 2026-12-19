import { createHash } from "node:crypto";
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import { mediaReport, sweep, type MediaReport, type Sweep } from "../../lib/platform-health/evidence";
import { folder, read } from "../../lib/platform-health/state";
import { save } from "../../lib/platform-backups/state";
import { readConfig } from "../postgres/storage-config.mjs";
import { runtimeQuery, type Query } from "./postgres";

const batch = 12,
  cap = 256 * 1024;
const item = z.object({
  id: z.string().uuid(),
  realm: z.enum(["estio", "substo"]),
  bucket: z.string(),
  key: z.string().max(1024),
  bytes: z.number().nonnegative().nullable(),
  hash: z.string().nullable(),
});
type Item = z.infer<typeof item>;
const progress = mediaReport.extend({ cursor: z.string().uuid().nullable() });
type Progress = z.infer<typeof progress>;
export function page(query: Query, cursor: string | null) {
  const where = cursor ? "WHERE m.id > '" + z.string().uuid().parse(cursor) + "'::uuid" : "";
  return z
    .array(item)
    .max(batch + 1)
    .parse(
      query(`SELECT coalesce(json_agg(t),'[]') FROM (
    SELECT m.id,l."authRealm" AS realm,m.bucket_id AS bucket,m.object_key AS key,m.byte_size AS bytes,m.sha256 AS hash
    FROM studio.studio_media_objects m JOIN public."Location" l ON l.id=m.location_id
    ${where} ORDER BY m.id LIMIT ${batch + 1}) t`),
    );
}
function empty() {
  return { checked: 0, found: 0, bytes: 0, missing: 0, errors: 0, mismatch: 0, verified: 0, verifiedAt: null };
}
function realm() {
  return { source: empty(), copy: empty() };
}
type Store = {
  head: (key: string) => Promise<number | null>;
  digest: (key: string, size: number) => Promise<string>;
};
function store(config: ReturnType<typeof readConfig>) {
  const { bucket: Bucket, ...settings } = config;
  const client = new S3Client({ ...settings, region: "auto", forcePathStyle: true, maxAttempts: 1 });
  return {
    close: () => client.destroy(),
    async head(Key: string) {
      try {
        const r = await client.send(new HeadObjectCommand({ Bucket, Key }), {
          abortSignal: AbortSignal.timeout(2500),
        });
        if (r.ContentLength === undefined) throw Error();
        return r.ContentLength;
      } catch (e) {
        if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw e;
      }
    },
    async digest(Key: string, size: number) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key, Range: "bytes=0-" + (size - 1) }), {
        abortSignal: AbortSignal.timeout(4000),
      });
      if (!r.Body || !("destroy" in r.Body) || r.ContentLength !== size) {
        if (r.Body && "destroy" in r.Body) r.Body.destroy();
        throw Error();
      }
      const hash = createHash("sha256");
      let bytes = 0;
      for await (const chunk of r.Body) {
        bytes += chunk.length;
        if (bytes > size) throw Error();
        hash.update(chunk);
      }
      if (bytes !== size) throw Error();
      return hash.digest("hex");
    },
  };
}
export async function inspect(
  rows: Item[],
  prior: Progress | null,
  bucket: string,
  source: Store,
  copy: Store | null,
  at: number,
): Promise<Progress> {
  const same = prior?.current?.mirror === !!copy;
  const current: Sweep =
    same && prior?.current
      ? sweep.parse(prior.current)
      : { start: at, at, mirror: !!copy, estio: realm(), substo: realm() };
  current.at = at;
  const sampled = new Set<string>();
  for (const row of rows.slice(0, batch)) {
    for (const kind of ["source", "copy"] as const) {
      const client = kind === "source" ? source : copy;
      if (!client) continue;
      const stats = current[row.realm][kind];
      stats.checked++;
      try {
        if (
          row.bucket !== bucket ||
          !/^[a-zA-Z0-9_-]+\//.test(row.key) ||
          /(^|\/)\.{1,2}(\/|$)|[\\\x00-\x1f]/.test(row.key) ||
          /^(postgres-backups|__estio_knowledge_erasure)\//.test(row.key)
        )
          throw Error();
        const size = await client.head(row.key);
        if (size === null) {
          stats.missing++;
          continue;
        }
        stats.found++;
        stats.bytes += size;
        if (row.bytes !== null && row.bytes !== size) {
          stats.mismatch++;
          continue;
        }
        const label = row.realm + kind;
        if (size > 0 && size <= cap && row.hash && /^[0-9a-f]{64}$/.test(row.hash) && !sampled.has(label)) {
          sampled.add(label);
          if ((await client.digest(row.key, size)) !== row.hash) stats.mismatch++;
          else {
            stats.verified++;
            stats.verifiedAt = at;
          }
        }
      } catch {
        stats.errors++;
      }
    }
  }
  return rows.length > batch
    ? { cursor: rows[batch - 1].id, current, last: prior?.last ?? null, failed: false }
    : { cursor: null, current: null, last: current, failed: false };
}
export async function inventory() {
  const previous = await read(progress, folder + "/inventory.json");
  const config = readConfig();
  const source = store(config);
  let copy: ReturnType<typeof store> | null = null;
  try {
    if (process.env.HEALTH_COPY_ACCOUNT_ID) {
      const id = z
        .string()
        .regex(/^[a-f0-9]{32}$/)
        .parse(process.env.HEALTH_COPY_ACCOUNT_ID);
      const endpoint = "https://" + id + ".r2.cloudflarestorage.com";
      if (
        !/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com\/?$/.test(config.endpoint) ||
        new URL(config.endpoint).origin === endpoint ||
        !process.env.HEALTH_COPY_ACCESS_KEY ||
        !process.env.HEALTH_COPY_SECRET
      )
        throw Error();
      copy = store({
        endpoint,
        bucket: z
          .string()
          .regex(/^[a-z0-9-]{3,63}$/)
          .parse(process.env.HEALTH_COPY_BUCKET),
        credentials: {
          accessKeyId: process.env.HEALTH_COPY_ACCESS_KEY,
          secretAccessKey: process.env.HEALTH_COPY_SECRET,
        },
      });
    }
    const cursor = previous?.current?.mirror === !!copy ? previous.cursor : null;
    const result = await inspect(page(runtimeQuery(), cursor), previous, config.bucket, source, copy, Date.now());
    await save("inventory.json", progress.parse(result), folder);
  } catch {
    const failure: MediaReport = {
      last: previous?.last ?? null,
      current: previous?.current ?? null,
      failed: true,
    };
    await save("inventory.json", { ...failure, cursor: previous?.cursor ?? null }, folder);
    throw Error();
  } finally {
    source.close();
    copy?.close();
  }
}
