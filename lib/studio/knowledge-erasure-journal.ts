import { createHmac, timingSafeEqual } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import { createStudioR2Store, readStudioR2Config } from "./media-r2";
import type { KnowledgeErasureLedgerEntry } from "./knowledge-erasure-db";

export const ERASURE_LEDGER_PREFIX = "__estio_knowledge_erasure/v1/";
const MAX_RECORD_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS = 10_000;
const HEX = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uuid = z.string().regex(UUID);
const opaque = z.string().regex(/^[A-Za-z0-9:_-]{1,200}$/);
const hex = z.string().regex(HEX);
const entrySchema = z.object({
  locationId: opaque,
  requestId: uuid,
  kind: z.enum(["paste", "watch", "library"]),
  originalId: uuid,
  app: z.enum(["estio", "substo"]),
  actor: opaque,
  createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T[0-9:.+-]+Z?$/),
  dependencies: z.array(z.object({
    kind: z.string().regex(/^[a-z_]{1,32}$/),
    address: z.string().regex(/^[a-f0-9:/undo-]{1,100}$/),
  }).strict()),
}).strict();
const payloadSchema = z.object({
  version: z.literal(1), ledgerId: uuid, position: z.number().int().min(0).max(MAX_RECORDS),
  previous: hex.nullable(), entry: entrySchema.nullable(),
}).strict();
const recordSchema = z.object({ payload: z.string(), mac: hex }).strict();
const positionSchema = z.object({ ledgerId: uuid, position: z.number().int().min(0).max(MAX_RECORDS), mac: hex }).strict();

export type JournalEntry = KnowledgeErasureLedgerEntry & { locationId: string };
export type JournalPosition = { ledgerId: string; position: number; mac: string };
export type JournalRecord = JournalPosition & { entry: JournalEntry | null };
export interface ErasureJournalStore {
  listPage(prefix: string, cursor: string | null, limit: number): Promise<{ keys: string[]; next: string | null }>;
  read(key: string): Promise<string>;
  create(key: string, body: string): Promise<void>;
  readHead(key: string): Promise<{ body: string; etag: string } | null>;
  putHead(key: string, body: string, etag: string | null): Promise<void>;
}
export type ErasureJournal = ReturnType<typeof createErasureJournal>;

/** An append-only, authenticated journal. Its R2 prefix must have an indefinite bucket lock. */
export function createErasureJournal(ledgerId: string, signingKey: string, store: ErasureJournalStore) {
  if (!UUID.test(ledgerId) || signingKey.length < 32) throw new Error("Invalid Knowledge erasure journal configuration");
  const namespace = ERASURE_LEDGER_PREFIX + ledgerId + "/";
  const prefix = namespace + "records/";
  const headKey = namespace + "head.json";
  const keyFor = (position: number) => prefix + String(position).padStart(8, "0") + ".json";
  const sign = (payload: string) => createHmac("sha256", signingKey)
    .update("estio-knowledge-erasure-journal-v1\0").update(payload).digest("hex");

  async function keys() {
    const listed: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await store.listPage(prefix, cursor, 250);
      if (page.keys.length > 250 || (page.next && (!page.keys.length || page.next === cursor))) {
        throw new Error("Knowledge erasure journal listing is incomplete");
      }
      listed.push(...page.keys);
      cursor = page.next;
      if (listed.length > MAX_RECORDS + 1) throw new Error("Knowledge erasure journal exceeds the supported size");
    } while (cursor);
    listed.sort();
    if (listed.some((key, index) => key !== keyFor(index))) throw new Error("Knowledge erasure journal has a gap");
    return listed;
  }

  function authenticate(raw: string, domain = "") {
    if (Buffer.byteLength(raw) > MAX_RECORD_BYTES) throw new Error("Knowledge erasure journal record is too large");
    const { payload, mac } = recordSchema.parse(JSON.parse(raw));
    if (!timingSafeEqual(Buffer.from(mac, "hex"), Buffer.from(sign(domain + payload), "hex"))) {
      throw new Error("Knowledge erasure journal authentication failed");
    }
    return { payload: JSON.parse(payload), mac };
  }

  async function readHead() {
    const value = await store.readHead(headKey);
    if (!value) return null;
    const position = positionSchema.parse(authenticate(value.body, "head\0").payload);
    if (position.ledgerId !== ledgerId) throw new Error("Knowledge erasure journal head belongs to another installation");
    return { ...position, etag: value.etag };
  }

  async function putHead(record: JournalPosition, etag: string | null) {
    const payload = JSON.stringify({ ledgerId, position: record.position, mac: record.mac });
    await store.putHead(headKey, JSON.stringify({ payload, mac: sign("head\0" + payload) }), etag);
  }

  async function load(): Promise<JournalRecord[]> {
    const head = await readHead();
    const listed = await keys();
    if (!head || !listed.length) throw new Error("Knowledge erasure journal is missing its head or genesis");
    const result: JournalRecord[] = [];
    for (let offset = 0; offset < listed.length; offset += 12) {
      const batch = await Promise.all(listed.slice(offset, offset + 12).map(async key => {
        const { payload, mac } = authenticate(await store.read(key));
        return { ...payloadSchema.parse(payload), mac };
      }));
      for (const { position, previous, ledgerId: id, entry, mac } of batch) {
        if (id !== ledgerId || position !== result.length || previous !== (result.at(-1)?.mac ?? null) ||
            (position === 0) !== (entry === null)) throw new Error("Knowledge erasure journal chain is invalid");
        result.push({ ledgerId, position, mac, entry });
      }
    }
    const identities = new Set<string>();
    for (const { entry } of result) {
      if (!entry) continue;
      const identity = JSON.stringify([entry.locationId, entry.requestId]);
      if (identities.has(identity)) throw new Error("Duplicate Knowledge erasure journal request");
      identities.add(identity);
    }
    if (result[head.position]?.mac !== head.mac) throw new Error("Knowledge erasure journal is stale or incomplete");
    // A verified immutable record can survive a failed head update. Move the
    // head forward with CAS. A stale listing can never move the head back.
    const tip = result[result.length - 1];
    if (head.position < tip.position) await putHead(tip, head.etag);
    return result;
  }

  async function write(position: number, previous: string | null, entry: JournalEntry | null): Promise<JournalRecord> {
    const payload = JSON.stringify(payloadSchema.parse({ version: 1, ledgerId, position, previous, entry }));
    const mac = sign(payload);
    const raw = JSON.stringify({ payload, mac });
    if (Buffer.byteLength(raw) > MAX_RECORD_BYTES) throw new Error("Knowledge erasure journal record is too large");
    // Never replace an entry. A lost response is recovered from the journal on the next run.
    await store.create(keyFor(position), raw);
    if (await store.read(keyFor(position)) !== raw) throw new Error("Knowledge erasure journal write was not verified");
    return { ledgerId, position, mac, entry };
  }

  return {
    ledgerId,
    load,
    async initialize() {
      const listed = await keys();
      if (await readHead() || listed.length > 1) throw new Error("Knowledge erasure journal already exists");
      const genesis = listed.length
        ? authenticate(await store.read(keyFor(0)))
        : null;
      if (genesis) {
        const payload = payloadSchema.parse(genesis.payload);
        if (payload.ledgerId !== ledgerId || payload.position !== 0 || payload.previous !== null || payload.entry !== null) {
          throw new Error("Knowledge erasure journal genesis is invalid");
        }
      }
      const record = genesis ? { ledgerId, position: 0, entry: null, mac: genesis.mac } : await write(0, null, null);
      await putHead(record, null);
      return record;
    },
    async append(tip: JournalRecord, entry: JournalEntry) {
      const head = await readHead();
      if (!head || head.position !== tip.position || head.mac !== tip.mac) {
        throw new Error("Knowledge erasure journal advanced during admission");
      }
      const record = await write(tip.position + 1, tip.mac, entry);
      await putHead(record, head.etag);
      return record;
    },
    async verifyTip(tip: JournalRecord) {
      const head = await readHead();
      const listed = await keys();
      if (!head || head.position !== tip.position || head.mac !== tip.mac ||
        listed.length !== tip.position + 1 || authenticate(await store.read(keyFor(tip.position))).mac !== tip.mac) {
        throw new Error("Knowledge erasure journal advanced or is incomplete");
      }
    },
  };
}

export function productionErasureJournal(env = process.env) {
  const config = readStudioR2Config(env);
  const ledgerId = env.STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID;
  if (!config || !ledgerId) throw new Error("Knowledge erasure journal is unavailable");
  const bucket = config.bucket;
  const client = new S3Client({ region: "auto", endpoint: config.endpoint, forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  async function read(key: string) {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }),
      { abortSignal: AbortSignal.timeout(10_000) });
    try {
      if (!object.Body || object.ContentLength === undefined || object.ContentLength > MAX_RECORD_BYTES || !object.ETag) {
        throw new Error("Knowledge erasure journal record is unavailable");
      }
      return { body: await object.Body.transformToString(), etag: object.ETag };
    } finally {
      if (object.Body && "destroy" in object.Body) object.Body.destroy();
    }
  }

  async function put(key: string, body: string, etag: string | null) {
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body,
      ContentType: "application/json", IfNoneMatch: etag ? undefined : "*", IfMatch: etag ?? undefined }),
    { abortSignal: AbortSignal.timeout(10_000) });
  }

  return createErasureJournal(ledgerId, env.STUDIO_KNOWLEDGE_ERASURE_SIGNING_KEY || config.secretAccessKey, {
    listPage: createStudioR2Store(config, client).listPage,
    async read(key) { return (await read(key)).body; },
    create: (key, body) => put(key, body, null),
    async readHead(key) {
      try { return await read(key); }
      catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
    putHead: put,
  });
}
