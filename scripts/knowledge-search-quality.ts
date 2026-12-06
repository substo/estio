/**
 * Recall@5 of search_knowledge (through the shared reader) against a fixture of owner questions and expected takeaway ids.
 * Environment: DIRECT_URL, KNOWLEDGE_LOCATION_ID, KNOWLEDGE_SUBJECT_ID. Optional: FIXTURE path. Read-only.
 */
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
async function main() { await run("question"); await run("keywords"); await run("longest"); }
main().finally(() => db.$disconnect());
