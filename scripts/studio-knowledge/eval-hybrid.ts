import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { knowledgeEmbedding } from "../../lib/ai/knowledge-embedding";
import { LocalKnowledgeEncoder } from "../../lib/studio/companion/knowledge-embedding";
import { lexicalTopK, phase2Retrieval, scoreLexicalPhrasing, type RetrievalHit } from "../../lib/studio/knowledge-eval/phase2-retrieval";

const url = new URL(process.env.DIRECT_URL ?? "");
if (url.hostname !== "localhost" || url.pathname !== "/knowledge_batch_b" || !url.searchParams.has("host")) {
  throw new Error("Use the disposable Batch B fixture database.");
}

const db = new PrismaClient({ datasourceUrl: url.href });
const actor = "kb-phase2-eval-owner";
const token = createHash("sha256").update("batch-b-evaluation-device").digest("hex");
const signal = AbortSignal.timeout(120_000);

async function main() {
  const encoder = new LocalKnowledgeEncoder();
  const elapsed: number[] = [];
  const encode = async (kind: "query" | "passage", batch: string[]) => {
    const start = performance.now();
    const vectors = await encoder.encode(kind, batch, signal);
    elapsed.push(Math.round(performance.now()-start));
    return vectors;
  };

  const { location, groups, subject } = phase2Retrieval;
  const outside = location+"-foreign";
  const requests = groups.flatMap(group => group.phrasings.map(phrasing => ({ group, ...phrasing, heldOut: false })));
  const retention = requests[0].group;
  requests.push({ group: retention, id: "held-out", query: "What is the recovery window for a live folder after removal?", heldOut: true });
  const vectors: number[][] = [];
  for (let at=0; at<requests.length; at+=8) {
    vectors.push(...await encode("query", requests.slice(at,at+8).map(request => request.query)));
  }

  const timings = await db.$transaction(async tx => {
    const [{ id: subjectId }] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM studio.studio_knowledge_topics
      WHERE location_id=${location} AND id=subject_id AND payload->>'name'=${subject}
    `;
    for (const loc of [location,outside]) {
      const deviceToken = createHash("sha256").update(token+loc).digest("hex");
      await tx.$executeRaw`
        INSERT INTO studio.studio_devices(location_id,app,name,created_by,token_hash,request_id,processing_enabled,seen_at,
          desired_config,config_status,config_version,applied_config_version,report)
        VALUES (${loc},'substo','Synthetic evaluation Mac',${actor},${deviceToken},gen_random_uuid(),true,clock_timestamp(),
          '{"models":["multilingual-e5-small"]}','applied',1,1,'{"healthy":true,"knowledgeEmbeddingProfile":"e5-onnx-cpu-v1"}')
      `;
      for (let tick=0; tick<12; tick++) {
        const [{ work }] = await tx.$queryRaw<{ work: null | { lease: string; profile: string; passages: string[] } }[]>`
          SELECT studio.studio_poll_knowledge_embeddings(${deviceToken},'substo',NULL) AS work
        `;
        if (!work) break;
        const returned = JSON.stringify({ lease: work.lease, profile: work.profile, vectors: await encode("passage", work.passages) });
        const [{ accepted }] = await tx.$queryRaw<{ accepted: boolean }[]>`
          SELECT studio.studio_return_knowledge_embeddings(${deviceToken},'substo',NULL,${returned}::jsonb) AS accepted
        `;
        if (!accepted) throw new Error("Evaluation batch rejected.");
      }
      const [{ active }] = await tx.$queryRaw<{ active: boolean }[]>`
        SELECT EXISTS(SELECT FROM studio.studio_knowledge_embedding_generations WHERE location_id=${loc} AND state='active') AS active
      `;
      if (!active) throw new Error("Evaluation generation did not promote.");
    }

    const readTimings: number[] = [];
    const scored: (ReturnType<typeof scoreLexicalPhrasing> & { mode: string; heldOut: boolean })[] = [];
    for (const [index, request] of requests.entries()) {
      const input = JSON.stringify({ query: request.query, limit: lexicalTopK });
      const embedding = JSON.stringify({ profile: knowledgeEmbedding.adapter, vector: vectors[index] });
      const readStarted = performance.now();
      const [{ lexical, vector, hybrid }] = await tx.$queryRaw<{
        lexical: { items: RetrievalHit[] }; vector: { items: RetrievalHit[]; mode: string }; hybrid: { items: RetrievalHit[]; mode: string };
      }[]>`
        SELECT studio.studio_knowledge_read(${location},${subjectId}::uuid,'search_knowledge',${input}::jsonb,'owner') AS lexical,
          studio.studio_search_knowledge_hybrid(${location},${subjectId}::uuid,${input}::jsonb,${embedding}::jsonb,true) AS vector,
          studio.studio_read_knowledge_hybrid(${location},'substo',${actor},${subjectId}::uuid,${input}::jsonb,${embedding}::jsonb) AS hybrid
      `;
      readTimings.push(Math.round((performance.now()-readStarted)*100)/100);
      if (hybrid.mode !== "hybrid_rrf" || vector.mode !== "vector") throw new Error("Evaluation did not use vectors.");
      const byMode = { lexical, vector, hybrid };
      for (const [mode, result] of Object.entries(byMode)) {
        const score = scoreLexicalPhrasing(request.group, request.id, result.items);
        if (score.hardNegatives.some(item => item.reason === "wrong-subject" || item.reason === "wrong-location")) {
          throw new Error("A scoped-out hit entered the evaluation.");
        }
        if (mode === "hybrid" && score.supportedFacts !== score.expectedFacts) {
          throw new Error(`Hybrid missed expected support for ${score.group}/${request.id}.`);
        }
        scored.push({ mode, heldOut: request.heldOut, ...score });
      }
    }
    const totals = ["lexical","vector","hybrid"].map(mode => {
      const rows = scored.filter(score => !score.heldOut && score.mode === mode);
      const sum = (field: "supportedFacts" | "expectedFacts" | "candidateCitations" | "unsupportedCitations") =>
        rows.reduce((total,row) => total+row[field],0);
      return { mode, recallAt8: sum("supportedFacts")/sum("expectedFacts"), supportedFacts: sum("supportedFacts"),
        expectedFacts: sum("expectedFacts"), candidateCitations: sum("candidateCitations"), unsupportedCitations: sum("unsupportedCitations") };
    });
    console.log(JSON.stringify({ totals, phrasings: scored }, null, 2));
    return readTimings;
  }, { timeout: 120_000 });
  console.log(JSON.stringify({ encoderBatchMs: elapsed, combinedReadMs: timings }));
}

main().finally(() => db.$disconnect());
