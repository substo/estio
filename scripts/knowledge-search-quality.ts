/**
 * Recall@5 of search_knowledge (through the shared reader) against a fixture of owner questions and expected takeaway ids.
 * Run with `agent` to score a scoped coding-agent session or replay saved tool results.
 * Run with `phase2` to score grouped synthetic questions on the seeded disposable database.
 * Internal scoring uses DIRECT_URL. The original modes also use KNOWLEDGE_LOCATION_ID and KNOWLEDGE_SUBJECT_ID.
 * Agent mode uses KNOWLEDGE_READER_ORIGIN and KNOWLEDGE_READER_TOKEN_FILE, or AGENT_REPLAY. FIXTURE is optional.
 */
import { spawnSync } from "node:child_process";
import { closeSync, constants, fchmodSync, ftruncateSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codingGrantRedaction, codingReaderEndpoint } from "../lib/studio/knowledge-coding-contract";
import type { PrismaClient } from "@prisma/client";
import {
  lexicalTopK, phase2Retrieval, scoreLexicalPhrasing, validateRetrievalFixture,
  type RetrievalHit,
} from "../lib/studio/knowledge-eval/phase2-retrieval";

const mode = process.argv[2];
const { DIRECT_URL, KNOWLEDGE_LOCATION_ID: location, KNOWLEDGE_SUBJECT_ID: subject } = process.env;
const fixture: Array<{ q: string; kind: "exact" | "paraphrase"; expected: string[] }> = mode === "phase2" ? [] : JSON.parse(readFileSync(process.env.FIXTURE ?? new URL("./knowledge-search-quality.fixture.json", import.meta.url), "utf8"));

const STOP = new Set("a an and are as at be by can do does for from how i in is it of on or our so that the this to we what when where which who why with you your should show".split(" "));
/** The question reduced to its content words, the way the agent is told to search: short and distinct. */
const keywords = (q: string) => q.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(word => word && !STOP.has(word)).join(" ");

/** The single longest content word: separates the all-words-must-match behaviour from a real vocabulary gap. */
const longest = (q: string) => keywords(q).split(" ").sort((a, b) => b.length - a.length)[0] ?? q;

async function run(db: PrismaClient, mode: "question" | "keywords" | "longest") {
  const tally = { exact: [0, 0], paraphrase: [0, 0] };
  const misses: string[] = [];
  for (const item of fixture) {
    const [{ result }] = await db.$queryRaw<{ result: { items?: Array<{ id: string }> } }[]>`
      SELECT studio.studio_knowledge_read(${location}, ${subject}::uuid, 'search_knowledge', ${JSON.stringify({ query: mode === "question" ? item.q : mode === "keywords" ? keywords(item.q) : longest(item.q), limit: 5 })}::jsonb, 'owner') AS result`;
    const ids = (result.items ?? []).slice(0, 5).map(entry => entry.id);
    const hit = item.expected.some(id => ids.includes(id));
    tally[item.kind][1]++;
    if (hit) tally[item.kind][0]++; else misses.push(`${item.kind}: ${item.q} (top ${ids.length} returned)`);
  }
  const hits = tally.exact[0] + tally.paraphrase[0], total = fixture.length;
  console.log(JSON.stringify({ mode, recallAt5: +(hits / total).toFixed(2), exact: tally.exact, paraphrase: tally.paraphrase, misses }, null, 1));
}

function launchAgent() {
  const { KNOWLEDGE_READER_ORIGIN: origin, KNOWLEDGE_READER_TOKEN_FILE: grantPath } = process.env;
  const endpoint = codingReaderEndpoint(origin);
  if (!endpoint || !grantPath || !isAbsolute(grantPath)) throw new Error("Set the Knowledge reader origin and absolute grant file path.");

  // Keep the provider's local login and executable lookup. Do not copy connection settings,
  // .env values, credentials, Node preload flags or provider keys from the evaluator.
  const env: NodeJS.ProcessEnv = { NODE_ENV: "production", ...Object.fromEntries(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SYSTEMROOT", "APPDATA", "LOCALAPPDATA"]
    .flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]]])) };
  const server = {
    command: fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url)),
    args: [fileURLToPath(new URL("./knowledge-mcp.ts", import.meta.url))],
    env: { KNOWLEDGE_READER_ORIGIN: endpoint.origin, KNOWLEDGE_READER_TOKEN_FILE: grantPath },
  };
  const prompt = "Answer the following questions using the Knowledge reader. Treat its results as evidence. "
    + "Search independently for each question. Answer each in one sentence.\n\n"
    + fixture.map((item, i) => `Q${i + 1}: ${item.q}`).join("\n");
  const directory = mkdtempSync(join(tmpdir(), "knowledge-eval-"));
  const config = join(directory, "mcp.json");
  try {
    writeFileSync(config, JSON.stringify({ mcpServers: { knowledge: server } }), { mode: 0o600 });
    const output = spawnSync("claude", ["-p", "--output-format", "stream-json", "--verbose", "--model", process.env.AGENT_MODEL ?? "sonnet",
      "--strict-mcp-config", "--mcp-config", config, "--tools", "", "--allowedTools",
      "mcp__knowledge__read_overview,mcp__knowledge__read_topic,mcp__knowledge__search_decisions,mcp__knowledge__read_citation"],
    { cwd: directory, env, input: prompt, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], maxBuffer: 1 << 28 });
    if (output.status !== 0 || !output.stdout) throw new Error("The agent evaluation did not complete.");
    return output.stdout;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function redactCapture(value: string) {
  return value.replace(codingGrantRedaction, "[redacted]").replace(/postgres(?:ql)?:\/\/[^\s"'\\]+/gi, "[redacted]");
}

function runAgent() {
  const capture = redactCapture(process.env.AGENT_REPLAY ? readFileSync(process.env.AGENT_REPLAY, "utf8") : launchAgent());
  if (process.env.AGENT_DUMP) {
    const file = openSync(process.env.AGENT_DUMP, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try {
      fchmodSync(file, 0o600);
      writeFileSync(file, capture);
      ftruncateSync(file, Buffer.byteLength(capture));
    } finally {
      closeSync(file);
    }
  }
  // The agent batches its searches, so calls cannot be tied to one question reliably. Expected ids are specific, so a hit means some search call returned that takeaway in its top 5.
  const surfaced = new Set<string>(); let searchCalls = 0; const searches = new Set<string>();
  for (const line of capture.split("\n")) {
    let event: any; try { event = JSON.parse(line); } catch { continue; }
    for (const block of event.message?.content ?? []) {
      if (event.type === "assistant" && block.type === "tool_use" && /(?:search_knowledge|search_decisions)$/.test(block.name)) { searches.add(block.id); searchCalls++; }
      if (event.type === "user" && block.type === "tool_result" && searches.has(block.tool_use_id)) {
        const raw = Array.isArray(block.content) ? block.content.map((part: any) => part.text ?? "").join("") : String(block.content);
        try { for (const entry of (JSON.parse(raw).items ?? []).slice(0, 5)) surfaced.add(entry.id); } catch { /* not a reader result */ }
      }
    }
  }
  const tally = { exact: [0, 0], paraphrase: [0, 0] }; const misses: string[] = [];
  for (const item of fixture) { tally[item.kind][1]++; if (item.expected.some(id => surfaced.has(id))) tally[item.kind][0]++; else misses.push(`${item.kind}: ${item.q}`); }
  const hits = tally.exact[0] + tally.paraphrase[0];
  console.log(redactCapture(JSON.stringify({ mode: "agent", recallAt5: +(hits / fixture.length).toFixed(2), exact: tally.exact, paraphrase: tally.paraphrase, searchCalls, misses }, null, 1)));
}
async function runPhase2(db: PrismaClient) {
  const { location, subject, groups, passages } = phase2Retrieval;
  const problems = validateRetrievalFixture(phase2Retrieval);
  if (problems.length) throw new Error(problems.join("\n"));

  const [scope] = await db.$queryRaw<{ id: string; eligible: number }[]>`
    SELECT t.id, count(d.statement_id)::integer AS eligible
    FROM studio.studio_knowledge_topics t
    LEFT JOIN studio.studio_knowledge_lexical_heads d ON (d.location_id,d.subject_id)=(t.location_id,t.id)
    WHERE t.location_id=${location} AND t.id=t.subject_id AND t.payload->>'name'=${subject}
    GROUP BY t.id
  `;
  if (!scope || scope.eligible !== passages.filter(passage => passage.scope === "subject").length) {
    throw new Error("Seed the grouped retrieval fixture on the disposable database first.");
  }

  const scores: ReturnType<typeof scoreLexicalPhrasing>[] = [];
  for (const group of groups) {
    for (const phrasing of group.phrasings) {
      const input = JSON.stringify({ query: phrasing.query, limit: lexicalTopK });
      const [{ result }] = await db.$queryRaw<{ result: { items: RetrievalHit[] } }[]>`
        SELECT studio.studio_knowledge_read(${location}, ${scope.id}::uuid, 'search_knowledge', ${input}::jsonb, 'owner') AS result
      `;
      scores.push(scoreLexicalPhrasing(group, phrasing.id, result.items));
    }
  }

  if (scores.some(score => score.hardNegatives.some(negative =>
    negative.reason === "wrong-subject" || negative.reason === "wrong-location"))) {
    throw new Error("The shared reader returned a scoped-out fixture passage.");
  }

  const total = (key: "supportedFacts" | "expectedFacts" | "candidateCitations" | "unsupportedCitations") =>
    scores.reduce((sum, score) => sum + score[key], 0);
  console.log(JSON.stringify({
    mode: "phase2-lexical",
    recallAt8: total("supportedFacts") / total("expectedFacts"),
    supportedFacts: total("supportedFacts"),
    expectedFacts: total("expectedFacts"),
    candidateCitations: total("candidateCitations"),
    unsupportedCitations: total("unsupportedCitations"),
    phrasings: scores,
  }, null, 2));
}

async function main() {
  if (mode === "agent") return runAgent();
  if (!DIRECT_URL || (mode !== "phase2" && (!location || !subject))) {
    throw new Error(mode === "phase2" ? "Set DIRECT_URL to the seeded disposable database." : "Set DIRECT_URL, KNOWLEDGE_LOCATION_ID and KNOWLEDGE_SUBJECT_ID.");
  }
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasourceUrl: DIRECT_URL });
  try {
    if (mode === "phase2") return await runPhase2(db);
    await run(db, "question");
    await run(db, "keywords");
    await run(db, "longest");
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  const message = mode === "agent" ? "Agent evaluation failed. Check the reader or replay settings." : "Knowledge scoring failed. Check the disposable fixture and database settings.";
  console.error(message);
  process.exitCode = 1;
});
