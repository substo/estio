import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mock, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PrismaClient } from "@prisma/client";
import { codingReaderPath } from "../../lib/studio/knowledge-coding-contract";
import { createStudioDb } from "../../lib/studio/db";

const database = process.env.STUDIO_TEST_DATABASE_URL;
if (database && !/\/estio-(?:studio-test|coding-reader)\.[^/]+\/socket$/.test(new URL(database).searchParams.get("host") ?? "")) {
  throw new Error("Run the transport test only against a disposable Studio cluster.");
}
const realm = "substo" as const;
const subject = async (db: PrismaClient, location: string, user: string, name: string) => {
  const [{ id }] = await db.$queryRaw<{ id: string }[]>`
    SELECT studio.studio_create_knowledge_subject(${location},'substo',${user},gen_random_uuid(),${name},'product',ARRAY['feature'])->>'topicId' AS id`;
  return id;
};

async function decision(db: PrismaClient, location: string, root: string, topic: string, label: string, visibility = "location") {
  const statementId = randomUUID(), evidence1 = randomUUID(), evidence2 = randomUUID();
  const old = `${label} gate Opens at seven.`;
  const current = `${label} gate Opens at eleven.`;
  const { source, excerpt } = await db.$transaction(async tx => {
    await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
    const [{ source }] = await tx.$queryRaw<{ source: string }[]>`
      SELECT studio.studio_knowledge_ensure_source(${location},${root}::uuid,'pasted_notes',${label} || ' rules') AS source`;
    const [{ excerpt }] = await tx.$queryRaw<{ excerpt: string }[]>`
      SELECT studio.studio_knowledge_save_excerpt(${location},${root}::uuid,${source}::uuid,${old},
        '{"path":"fixture.ts","line_start":2,"line_end":2,"privatePath":"/private/fixture/secret"}',
        '{"url":"https://synthetic-user:synthetic-password@example.invalid/notes"}') AS excerpt`;
    await tx.$executeRaw`UPDATE studio.studio_knowledge_subject_sources SET visibility=${visibility}
      WHERE location_id=${location} AND id=${source}::uuid`;
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statements
      (location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
      VALUES(${location},${statementId}::uuid,${root}::uuid,${topic}::uuid,'approved','internal','{"kind":"participant_decision"}',1)`;
    for (const [revision, quote, evidenceId] of [[1, old, evidence1], [2, current, evidence2]] as const) {
      const currentExcerpt = revision === 1 ? excerpt : (await tx.$queryRaw<{ id: string }[]>`
        SELECT studio.studio_knowledge_save_excerpt(${location},${root}::uuid,${source}::uuid,${quote},'{}','{}') AS id`)[0].id;
      const levels = JSON.stringify({ headline: quote, bullets: ["Gate schedule", "Opening time", "Access rule"].map(heading => ({
        text: `**${heading}:** ${quote}`, citations: [evidenceId],
      })), sentenceSpans: [{ start: 0, end: quote.length, citations: [evidenceId] }] });
      await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statement_revisions
        (location_id,statement_id,revision_no,full_text,levels,reason,original_status)
        VALUES(${location},${statementId}::uuid,${revision}::bigint,${quote},${levels}::jsonb,'synthetic decision','approved')`;
      await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statement_evidence
        (location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority,relation)
        VALUES(${location},${statementId}::uuid,${revision}::bigint,${evidenceId}::uuid,${currentExcerpt}::uuid,${currentExcerpt}::uuid,
          jsonb_build_object('quote',${quote}::text),'internal','supports')`;
      await tx.$queryRaw`SELECT studio.studio_knowledge_record_quote_anchor(${location},${statementId}::uuid,${revision}::bigint,
        ${evidenceId}::uuid,${currentExcerpt}::uuid,encode(sha256(convert_to(${quote},'UTF8')),'hex'),0,octet_length(${quote}),${quote})::text`;
    }
    await tx.$executeRaw`UPDATE studio.studio_knowledge_statements SET head_revision=2
      WHERE location_id=${location} AND id=${statementId}::uuid`;
    return { source, excerpt };
  });
  return { statementId, source, excerpt, old, current, citation: { statementId, revision: 1, evidenceId: evidence1 } };
}

test("coding agent stdio reaches the authenticated route and current PostgreSQL reader", { skip: !database, timeout: 60_000 }, async () => {
  const db = new PrismaClient({ datasourceUrl: database });
  const dir = await mkdtemp(join(tmpdir(), "knowledge-coding-test-"));
  const appHost = "coding-studio.fixture.invalid";
  process.env.SUBSTO_APP_HOSTS = appHost;
  mock.module("server-only", { namedExports: {} });
  mock.module("../../lib/studio/studio-db", { namedExports: { studioDb: createStudioDb(db) } });
  const suffix = randomUUID().slice(0, 8);
  const scopeA = { app: realm, locationId: `coding-reader-a-${suffix}`, userId: `coding-owner-a-${suffix}` };
  const scopeB = { app: realm, locationId: `coding-reader-b-${suffix}`, userId: `coding-owner-b-${suffix}` };
  const session: { userId: string; actor?: object } = { userId: scopeA.userId };
  let access: { app: string; locationId: string; userId: string; role: string } | null = null;
  const auth = async () => session;
  mock.module("@clerk/nextjs/server", { namedExports: { auth } });
  // tsx can load Clerk's CommonJS entry during the server action.
  const nodeRequire = createRequire(import.meta.url);
  const clerkPath = nodeRequire.resolve("@clerk/nextjs/server");
  nodeRequire.cache[clerkPath] = { id: clerkPath, filename: clerkPath, loaded: true, exports: { auth } } as never;
  mock.module("../../lib/studio/access", { namedExports: { getStudioAccess: async (id: string) => access?.locationId === id ? access : null } });
  const { POST } = await import("../../app/api/studio/knowledge/coding-reader/route");
  const { manageCodingGrant } = await import("../../lib/studio/knowledge-coding-server");
  const { changeCodingReaderGrant } = await import("../../app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/settings/coding-reader-action");
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    try {
      requests.push(req.url ?? "");
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part);
      const body = Buffer.concat(parts).toString();
      assert.match(req.headers.authorization ?? "", /^Bearer estio_kr_[a-f0-9]{64}$/);
      assert.doesNotMatch(body, /estio_kr_|postgres(?:ql)?:\/\//);
      const response = await POST(new Request(`http://localhost${req.url}`, {
        method: "POST", headers: { host: appHost, authorization: req.headers.authorization ?? "" }, body,
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } catch {
      res.writeHead(500).end();
    }
  });
  const clients: Client[] = [];
  try {
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;
    await db.$executeRaw`CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
      LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$`;
    for (const scope of [scopeA, scopeB]) {
      await db.$queryRaw`SELECT studio.studio_create_substo_location(${scope.locationId},'Synthetic brand',${scope.userId})::text`;
    }
    const a = await subject(db, scopeA.locationId, scopeA.userId, "Amber orchard");
    const sibling = await subject(db, scopeA.locationId, scopeA.userId, "Private sibling");
    const b = await subject(db, scopeB.locationId, scopeB.userId, "Blue orchard");
    const [{ id: topic }] = await db.$queryRaw<{ id: string }[]>`
      SELECT studio.studio_create_knowledge_topic(${scopeA.locationId},'substo',${scopeA.userId},gen_random_uuid(),${a}::uuid,${a}::uuid,'Decisions')->>'topicId' AS id`;
    const amber = await decision(db, scopeA.locationId, a, topic, "Amber");
    const blue = await decision(db, scopeB.locationId, b, b, "Blue");
    const hidden = await decision(db, scopeA.locationId, a, topic, "Restricted purple", "restricted");
    const separate = await decision(db, scopeA.locationId, sibling, sibling, "Other subject");

    // Exercise the same signed-in command the settings UI calls.
    access = { ...scopeA, role: "MEMBER" };
    assert.ok("error" in await changeCodingReaderGrant(scopeA.locationId, a, { action: "issue" }));
    access.role = "ADMIN";
    session.actor = {};
    assert.ok("error" in await changeCodingReaderGrant(scopeA.locationId, a, { action: "issue" }));
    delete session.actor;
    assert.ok("error" in await changeCodingReaderGrant(scopeB.locationId, b, { action: "issue" }));
    assert.ok("error" in await changeCodingReaderGrant(scopeA.locationId, topic, { action: "issue" }));
    const grants = await Promise.all([changeCodingReaderGrant(scopeA.locationId, a, { action: "issue" }),
      changeCodingReaderGrant(scopeA.locationId, a, { action: "issue" })]);
    const gA = grants.find(result => "grant" in result);
    assert.ok(gA?.token && grants.some(result => "error" in result), "only one concurrent issue succeeds");
    const gB = await manageCodingGrant(scopeB, b, "issue");
    assert.ok(gB.token && gB.grant);
    assert.deepEqual(await manageCodingGrant(scopeA, a, "get"), { grant: gA.grant, token: null });

    async function connect(token: string, name: string) {
      const file = join(dir, name);
      await writeFile(file, token, { mode: 0o600 });
      const transport = new StdioClientTransport({ command: resolve("node_modules/.bin/tsx"), args: [resolve("scripts/knowledge-mcp.ts")],
        env: { PATH: process.env.PATH ?? "", KNOWLEDGE_READER_ORIGIN: origin, KNOWLEDGE_READER_TOKEN_FILE: file }, stderr: "pipe" });
      const client = new Client({ name: "fixture-agent", version: "1.0.0" });
      clients.push(client);
      await client.connect(transport);
      return { client, file };
    }
    const [clientA, clientB] = await Promise.all([connect(gA.token, "amber"), connect(gB.token, "blue")]);
    const tools = await clientA.client.listTools();
    assert.deepEqual(tools.tools.map(tool => tool.name).sort(), ["read_citation", "read_overview", "read_topic", "search_decisions"]);
    async function call(connection: typeof clientA, name: string, args: Record<string, unknown> = {}) {
      const reply = await connection.client.callTool({ name, arguments: args });
      assert.ok(Array.isArray(reply.content));
      const [part] = reply.content;
      assert.equal(part.type, "text");
      const text = part.text as string;
      assert.doesNotMatch(text, /estio_kr_|postgres(?:ql)?:\/\/|synthetic-password|privatePath/);
      return { error: Boolean(reply.isError), text };
    }
    await chmod(clientA.file, 0o644);
    assert.deepEqual(await call(clientA, "read_overview"), { error: true, text: "Knowledge grant file unavailable." });
    await chmod(clientA.file, 0o600);
    const [overviewA, overviewB] = await Promise.all([call(clientA, "read_overview"), call(clientB, "read_overview")]);
    assert.match(overviewA.text, /Amber orchard/);
    assert.match(overviewA.text, /Amber gate Opens at eleven/);
    assert.doesNotMatch(overviewA.text, /Blue|Restricted purple|Other subject/);
    assert.match(overviewB.text, /Blue orchard/);
    assert.doesNotMatch(overviewB.text, /Amber|Restricted purple|Other subject/);
    assert.match((await call(clientA, "read_topic", { topicId: topic })).text, /Amber gate Opens at eleven/);
    const decisions = await call(clientA, "search_decisions", { query: "gate opens" });
    assert.match(decisions.text, /Amber gate Opens at eleven/);
    assert.doesNotMatch(decisions.text, /Restricted purple|Blue|Other subject/);
    const historical = JSON.parse((await call(clientA, "read_citation", amber.citation)).text);
    assert.equal(historical.quote, amber.old);
    assert.equal(historical.historical, true);
    assert.equal(historical.position.path, "fixture.ts");
    assert.deepEqual(historical.byteRange, { start: 0, end: Buffer.byteLength(amber.old) });

    for (const result of await Promise.all([
      call(clientA, "read_citation", blue.citation), call(clientA, "read_citation", separate.citation),
      call(clientA, "read_citation", hidden.citation), call(clientB, "read_topic", { topicId: topic }),
      call(clientA, "read_topic", { topicId: sibling }), call(clientA, "read_citation", { ...amber.citation, revision: 2 }),
    ])) assert.deepEqual(result, { error: true, text: "Knowledge unavailable." });
    for (const [name, input] of [["read_code", { cwd: dir }], ["propose_change", {}],
      ["read_overview", { locationId: scopeB.locationId, role: "owner" }]] as const) {
      assert.deepEqual(await call(clientA, name, input), { error: true, text: "Invalid Knowledge tool or arguments." });
    }
    const wrongEdition = await POST(new Request(origin + codingReaderPath, {
      method: "POST", headers: { host: "localhost", authorization: `Bearer ${gA.token}` },
      body: JSON.stringify({ tool: "read_overview", input: {} }),
    }));
    assert.equal(wrongEdition.status, 401);
    assert.equal(wrongEdition.headers.get("cache-control"), "no-store");
    assert.deepEqual(await wrongEdition.json(), { error: "Grant unavailable." });
    const unauthenticated = await POST(new Request(origin + codingReaderPath, { method: "POST", headers: { host: appHost } }));
    assert.equal(unauthenticated.status, 401);
    const [{ accessible }] = await db.$queryRaw<{ accessible: boolean }[]>`
      SELECT has_table_privilege('service_role','studio.studio_knowledge_coding_grants','SELECT')
        OR has_function_privilege('authenticated','studio.studio_read_knowledge_coding_grant(text,text,text,jsonb)','EXECUTE') AS accessible`;
    assert.equal(accessible, false);
    const wrongHost = await POST(new Request(origin + codingReaderPath, { method: "POST", headers: { host: "tenant.invalid" } }));
    assert.equal(wrongHost.status, 404);

    await db.$executeRaw`UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}'::jsonb
      WHERE location_id=${scopeA.locationId} AND id=${topic}::uuid`;
    assert.equal((await call(clientA, "read_topic", { topicId: topic })).error, true);
    assert.equal((await call(clientA, "read_citation", amber.citation)).error, true);
    assert.doesNotMatch((await call(clientA, "read_overview")).text, /Decisions|Amber gate/);
    await db.$executeRaw`UPDATE studio.studio_knowledge_topics SET payload=payload-'visibility'
      WHERE location_id=${scopeA.locationId} AND id=${topic}::uuid`;
    await db.$executeRaw`UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted'
      WHERE location_id=${scopeA.locationId} AND id=${amber.source}::uuid`;
    assert.equal((await call(clientA, "read_citation", amber.citation)).error, true);
    assert.doesNotMatch((await call(clientA, "read_overview")).text, /Amber gate|Restricted purple/);
    assert.doesNotMatch((await call(clientA, "search_decisions", { query: "gate opens" })).text, /Amber gate/);
    await db.$executeRaw`UPDATE studio.studio_knowledge_subject_sources SET visibility='location'
      WHERE location_id=${scopeA.locationId} AND id=${amber.source}::uuid`;
    await db.$queryRaw`SELECT studio.studio_retain_knowledge_source_quotes(${scopeA.locationId},
      ARRAY[${amber.source}::uuid,${hidden.source}::uuid],ARRAY[]::uuid[])::text`;
    const retained = JSON.parse((await call(clientA, "read_citation", amber.citation)).text);
    assert.equal(retained.quote, amber.old);
    assert.equal(retained.fromSnapshot, true);
    assert.equal(retained.source.removed, true);
    assert.equal((await call(clientA, "read_citation", hidden.citation)).error, true);

    await db.$executeRaw`UPDATE public."UserLocationRole" SET role='MEMBER' WHERE "locationId"=${scopeA.locationId}`;
    assert.deepEqual(await call(clientA, "read_overview"), { error: true, text: "Knowledge grant unavailable." });
    assert.equal((await call(clientB, "read_overview")).error, false);
    await db.$executeRaw`UPDATE public."UserLocationRole" SET role='ADMIN' WHERE "locationId"=${scopeA.locationId}`;
    const rotated = await changeCodingReaderGrant(scopeA.locationId, a, { action: "rotate", id: gA.grant.id });
    assert.ok("grant" in rotated && rotated.token);
    assert.equal((await call(clientA, "read_overview")).error, true);
    await writeFile(clientA.file, rotated.token, { mode: 0o600 });
    assert.equal((await call(clientA, "read_overview")).error, false);
    assert.ok("error" in await changeCodingReaderGrant(scopeA.locationId, a, { action: "revoke", id: gA.grant.id }));
    const revoked = await changeCodingReaderGrant(scopeA.locationId, a, { action: "revoke", id: rotated.grant.id });
    assert.ok("grant" in revoked && revoked.grant.revokedAt && revoked.token === null);
    assert.equal((await call(clientA, "read_overview")).error, true);
    await db.$executeRaw`UPDATE studio.studio_knowledge_coding_grants SET expires_at=clock_timestamp()-interval '1 second'
      WHERE id=${gB.grant.id}::uuid`;
    assert.equal((await call(clientB, "read_overview")).error, true);
    const fresh = await manageCodingGrant(scopeB, b, "issue");
    assert.ok(fresh.token);
    await writeFile(clientB.file, fresh.token, { mode: 0o600 });
    assert.equal((await call(clientB, "read_overview")).error, false);
    await db.$executeRaw`DELETE FROM public."_LocationToUser" WHERE "A"=${scopeB.locationId}`;
    assert.equal((await call(clientB, "read_overview")).error, true);
    assert.ok(requests.length > 10 && requests.every(path => path === codingReaderPath));
  } finally {
    await Promise.all(clients.map(client => client.close()));
    await new Promise<void>(done => server.close(() => done()));
    await db.$disconnect();
    await rm(dir, { recursive: true, force: true });
  }
});
