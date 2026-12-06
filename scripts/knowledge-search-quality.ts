/**
 * Recall@5 of search_knowledge (through the shared reader) against a fixture of owner questions and expected takeaway ids.
 * Run with `agent` as the argument to measure one real Claude agent with the read tools (one session, all questions) instead of raw search.
 * Environment: DIRECT_URL, KNOWLEDGE_LOCATION_ID, KNOWLEDGE_SUBJECT_ID. Optional: FIXTURE path. Read-only.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const { DIRECT_URL, KNOWLEDGE_LOCATION_ID: location, KNOWLEDGE_SUBJECT_ID: subject } = process.env;
if (!DIRECT_URL || !location || !subject) throw new Error("Set DIRECT_URL, KNOWLEDGE_LOCATION_ID and KNOWLEDGE_SUBJECT_ID.");
const fixture: Array<{ q: string; kind: "exact" | "paraphrase"; expected: string[] }> = JSON.parse(readFileSync(process.env.FIXTURE ?? new URL("./knowledge-search-quality.fixture.json", import.meta.url), "utf8"));
const db = new PrismaClient({ datasourceUrl: DIRECT_URL });

const STOP = new Set("a an and are as at be by can do does for from how i in is it of on or our so that the this to we what when where which who why with you your should show".split(" "));
/** The question reduced to its content words, the way the agent is told to search: short and distinct. */
const keywords = (q: string) => q.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(word => word && !STOP.has(word)).join(" ");

/** The single longest content word: separates the all-words-must-match behaviour from a real vocabulary gap. */
const longest = (q: string) => keywords(q).split(" ").sort((a, b) => b.length - a.length)[0] ?? q;

async function run(mode: "question" | "keywords" | "longest") {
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

/** One Claude session answers every question with the read tools; a question counts as a hit when any of its search calls returned an expected takeaway in the top 5. */
function runAgent() {
  const server = { command: "npx", args: ["tsx", "scripts/knowledge-mcp.ts"], env: { DIRECT_URL: DIRECT_URL!, KNOWLEDGE_LOCATION_ID: location!, KNOWLEDGE_SUBJECT_ID: subject! } };
  const prompt = "Answer each question below about the Substo project using only the knowledge tools. Treat every question independently and search again for each. "
    + "Before touching any tool for question N, write a line that starts with 'Q<N>:'. Then answer in one sentence.\n\n" + fixture.map((item, i) => `Q${i + 1}: ${item.q}`).join("\n");
  const out = spawnSync("claude", ["-p", prompt, "--output-format", "stream-json", "--verbose", "--model", process.env.AGENT_MODEL ?? "sonnet", "--strict-mcp-config",
    "--mcp-config", JSON.stringify({ mcpServers: { knowledge: server } }), "--allowedTools", "mcp__knowledge__list_outline,mcp__knowledge__search_knowledge,mcp__knowledge__read_section"],
    { encoding: "utf8", maxBuffer: 1 << 28 });
  const surfaced = fixture.map(() => new Set<string>()); const calls = fixture.map(() => 0); const owner = new Map<string, number>();
  let current = -1;
  for (const line of out.stdout.split("\n")) {
    let event: any; try { event = JSON.parse(line); } catch { continue; }
    for (const block of event.message?.content ?? []) {
      if (event.type === "assistant" && block.type === "text") { for (const m of block.text.matchAll(/(?:^|\n)\s*\**Q(\d+)/g)) current = Number(m[1]) - 1; }
      if (event.type === "assistant" && block.type === "tool_use" && /search_knowledge$/.test(block.name) && current >= 0) { owner.set(block.id, current); calls[current]++; }
      if (event.type === "user" && block.type === "tool_result" && owner.has(block.tool_use_id)) {
        const raw = Array.isArray(block.content) ? block.content.map((part: any) => part.text ?? "").join("") : String(block.content);
        try { for (const entry of (JSON.parse(raw).items ?? []).slice(0, 5)) surfaced[owner.get(block.tool_use_id)!].add(entry.id); } catch { /* not a reader result */ }
      }
    }
  }
  const tally = { exact: [0, 0], paraphrase: [0, 0] }; const misses: string[] = [];
  fixture.forEach((item, i) => { tally[item.kind][1]++; if (item.expected.some(id => surfaced[i].has(id))) tally[item.kind][0]++; else misses.push(`${item.kind}: ${item.q} (${calls[i]} searches)`); });
  const hits = tally.exact[0] + tally.paraphrase[0];
  console.log(JSON.stringify({ mode: "agent", recallAt5: +(hits / fixture.length).toFixed(2), exact: tally.exact, paraphrase: tally.paraphrase, searchCalls: calls.reduce((a, b) => a + b, 0), misses }, null, 1));
}
async function main() {
  if (process.argv[2] === "agent") return runAgent(); await run("question"); await run("keywords"); await run("longest"); }
main().finally(() => db.$disconnect());
