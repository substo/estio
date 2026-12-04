import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { createKnowledgeAgentHandler } from "../../lib/studio/companion/knowledge-agent";
import { createDeviceStudioQueue } from "../../lib/studio/companion/http-queue";
import { createLocalTextAdapter, type LocalProvider } from "../../lib/studio/companion/providers";
import { runNativeProcess, CompanionProcessError } from "../../lib/studio/companion/process";
import { createStudioDb } from "../../lib/studio/db";
import { readDeviceCommand, type DeviceOperation } from "../../lib/studio/devices-policy";
import { executeKnowledgeAgentTool } from "../../lib/studio/knowledge-agent/device";

const url = process.env.STUDIO_TEST_DATABASE_URL;
if (!url || !url.startsWith("postgresql://studio_test@localhost:55439/")) throw new Error("Run only against the disposable routing database.");

const client = new PrismaClient({ datasourceUrl: url });
const db = createStudioDb(client);
const adapters = { codex: createLocalTextAdapter("codex"), claude: createLocalTextAdapter("claude", async request => {
  try {
    const value = await runNativeProcess(request);
    if (request.args.includes("-p") && process.env.STUDIO_KB_AGENT_DEBUG === "1") {
      const events = value.stdout.trim().split("\n").map(line => JSON.parse(line));
      const init = events.find(e => e.type === "system" && e.subtype === "init");
      const result = events.findLast(e => e.type === "result");
      console.log(JSON.stringify({ diagnostic: "claude", tools: init?.tools, mcp: init?.mcp_servers,
        skills: init?.skills, subtype: result?.subtype, failed: result?.is_error, resultBytes: Buffer.byteLength(result?.result ?? "") }));
    }
    return value;
  } catch (error) {
    if (request.args.includes("-p") && process.env.STUDIO_KB_AGENT_DEBUG === "1") {
      console.log(JSON.stringify({ diagnostic: "claude", code: error instanceof CompanionProcessError ? error.code : "provider_rejected",
        errorClass: error instanceof CompanionProcessError ? error.stderr.match(/(?:Error: [A-Za-z ]{1,100}|HTTP [0-9]{3})/g)?.slice(-3) : undefined }));
    }
    throw error;
  }
}) };

async function run(provider: LocalProvider) {
  const token = "studio_device_" + randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const actor = "pilot-test-owner";
  const location = "knowledge-agent-" + provider;
  const code = provider === "claude" ? "KBCAADAA" : "KBCDXXAA";
  const [{ fixture }] = await client.$queryRaw<{ fixture: {
    subject: string; alerts: string; empty: string; notify: string; basics: string; takeaway: string; device: string;
  } }[]>`SELECT public.test_knowledge_agent_fixture(${location},${actor},${provider},${tokenHash},${code}) AS fixture`;
  const workerId = "kb-live-" + provider;
  const calls: Array<{ tool: string; error?: string; args?: string }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
    const operation = new URL(String(input)).pathname.split("/").at(-1) as DeviceOperation;
    const body = readDeviceCommand(operation, JSON.parse(String(init?.body)));
    const data = operation === "knowledge_agent_tool" ? await executeKnowledgeAgentTool(db, tokenHash, "substo", null, body)
      : await db.call("studio_knowledge_agent_device_command", {
        p_token_hash: tokenHash, p_app: "substo", p_operation: operation, p_body: body,
      });
    if (operation === "knowledge_agent_tool") {
      const error = (data as { error?: string })?.error;
      const input = body.input as Record<string, unknown>;
      const args = process.env.STUDIO_KB_AGENT_DEBUG === "1" ? JSON.stringify({ query: input.query, operation: input.operation,
        topic: input.targetTopicId, text: typeof input.text === "string" ? input.text.slice(0, 90) : undefined }) : undefined;
      calls.push({ tool: String(body.tool), ...(args ? { args } : {}), ...(error ? { error } : {}) });
    }
    return Response.json({ ok: true, data });
  };
  const credentials = { origin: "https://substo.com", token };
  const queue = createDeviceStudioQueue(credentials, { knowledgeAgentReady: () => true, fetcher });
  const handler = createKnowledgeAgentHandler({ credentials, deviceId: fixture.device, enabled: () => true,
    adapter: p => adapters[p], usage: async () => ({}), fetcher });
  const cases = [
    { name: "duplicate", expected: "none or corroborate", focus: fixture.alerts,
      paste: "Orchard Guide sends frost alerts at 2°C by default. Growers can change the threshold in Alerts settings." },
    { name: "correction", expected: "revise", focus: fixture.alerts,
      paste: "Correction to the Orchard Guide field handbook: The default frost alert threshold is 3°C, not 2°C. Growers can still change it in Alerts settings." },
    { name: "new fact", expected: "insert", focus: fixture.alerts,
      paste: "In Orchard Guide, growers can mute frost alert notifications for 24 hours from Alerts settings." },
    { name: "empty branch", expected: "insert", focus: fixture.empty,
      paste: "Orchard Guide records soil pH from a lab report and shows the previous measurement beside each new result." },
    { name: "buried duplicate", expected: "corroborate or none, plus one insert", focus: fixture.notify,
      paste: "Orchard Guide frost and pruning alerts never send paid SMS messages. Growers can also attach a photo to any log entry." },
    { name: "repeat only", expected: "none or corroborate", focus: fixture.empty,
      paste: "Orchard Guide exports pruning events as iCalendar entries." },
  ];
  const only = process.env.STUDIO_KB_AGENT_CASE;
  const paste = async (focus: string, text: string) => {
    await client.$executeRaw`UPDATE studio.studio_devices SET seen_at=clock_timestamp() WHERE id=${fixture.device}::uuid`;
    const [{ saved }] = await client.$queryRaw<{ saved: { jobId: string; pilot: boolean; recordId: string } }[]>`
      SELECT public.test_knowledge_agent_paste(${location},${actor},${fixture.subject}::uuid,${focus}::uuid,${text}) AS saved`;
    assert.equal(saved.pilot, true, "the Ask AI tool handoff selected the pilot");
    return saved;
  };
  for (const test of cases.filter(c => !only || c.name === only)) {
    calls.length = 0;
    const saved = await paste(test.focus, test.paste);
    const [job] = await queue.claim(workerId, 1, 120);
    assert.equal(job?.id, saved.jobId);
    const candidate = (job.route as { candidates: Array<{ kind: string }> }).candidates[0];
    assert.equal(candidate.kind, "device_" + provider);
    const controller = new AbortController();
    const timer = setInterval(() => { void queue.extend(job.id, workerId, 120, job.lease_token)
      .then(active => { if (!active) controller.abort(); }, () => controller.abort()); }, 30_000);
    const started = Date.now();
    try {
      const result = await handler(job, { workerId, signal: controller.signal });
      assert.equal(result.provider, provider);
      assert.equal(await queue.complete(job.id, workerId, result, job.lease_token), true);
      const proposals = await db.rows<{ operation: string; target: string | null; topic: string; before: string | null; after: string; reason: string; quote: string }>(Prisma.sql`
        SELECT u.pilot_change#>>'{input,operation}' AS operation,u.target_insight_id::text AS target,t.payload->>'name' AS topic,
          u.pilot_change#>>'{before,text}' AS before,u.proposed_statement AS after,u.reasoning AS reason,
          u.evidence_refs#>>'{0,citation,quote}' AS quote
        FROM studio.studio_knowledge_updates u JOIN studio.studio_knowledge_topics t ON t.location_id=u.location_id AND t.id=u.topic_id
        WHERE u.location_id=${location} AND u.produced_by_job_id=${job.id}::uuid`);
      const state = await db.one<{ reason: string | null }>(Prisma.sql`
        SELECT result->>'skipReason' AS reason FROM studio.studio_jobs WHERE id=${job.id}::uuid`);
      const replay = await paste(test.focus, test.paste);
      assert.deepEqual(replay, saved);
      const replayCount = await db.one<{ count: number }>(Prisma.sql`
        SELECT count(*)::int AS count FROM studio.studio_records
        WHERE location_id=${location} AND payload->>'description'=${test.paste}`);
      assert.equal(replayCount?.count, 1);
      const sms = (p: { after: string }) => /sms/i.test(p.after);
      const correct = test.name === "repeat only" ? proposals.every(p => p.operation === "corroborate")
        : test.name === "buried duplicate" ? proposals.filter(p => p.operation === "insert").length === 1
          && proposals.every(p => p.operation === "corroborate" || (p.operation === "insert" && /photo/i.test(p.after) && !sms(p)))
        : test.name === "duplicate" ? proposals.length <= 1 && proposals.every(p => p.operation === "corroborate")
        : proposals.length === 1 && proposals[0].operation === test.expected
          && proposals[0].topic === (test.name === "empty branch" ? "Soil tests" : "Frost alerts")
          && (test.name !== "correction" || proposals[0].target === fixture.takeaway && proposals[0].after.includes("3°C"));
      console.log(JSON.stringify({ provider, case: test.name, correct, proposals, skipReason: state?.reason, usage: result.usage, wallMs: result.wallMs, calls }));
    } catch (error) {
      await queue.fail(job.id, workerId, { code: "fixture_failed", message: "Local acceptance failed.", retryable: false }, job.lease_token).catch(() => undefined);
      console.log(JSON.stringify({ provider, case: test.name, correct: false, wallMs: Date.now() - started, error: error instanceof Error ? error.message : "unknown", calls }));
    } finally { clearInterval(timer); }
  }
}

async function main() {
  const only = process.env.STUDIO_KB_AGENT_PROVIDER;
  if (only && only !== "codex" && only !== "claude") throw new Error("Invalid pilot CLI fixture provider.");
  const providers: LocalProvider[] = only ? [only] : ["codex", "claude"];
  const outcomes = await Promise.allSettled(providers.map(run));
  for (const result of outcomes) if (result.status === "rejected") throw result.reason;
}
void main().finally(() => client.$disconnect());
