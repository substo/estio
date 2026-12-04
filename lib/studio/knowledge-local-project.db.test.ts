import assert from "node:assert/strict";
import test, { after } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "./db";
import { loadComparisonContext } from "./knowledge-local-project";

const databaseUrl = process.env.STUDIO_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).searchParams.get("host")?.includes("estio-studio-test.")) {
  throw new Error("Run the comparison context test against the disposable cluster in scripts/test-studio-ai-routing.sh");
}
const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
const db = createStudioDb(client);
after(() => client.$disconnect());

test("thread learning compares with the focused topic's whole subtree and the subject overview, never an empty list", async () => {
  const loc = `comparison-context-${crypto.randomUUID().slice(0, 8)}`, actor = "comparison-owner";
  await client.$executeRaw`SELECT studio.studio_create_substo_location(${loc},'Comparison context',${actor})`;
  const created = (name: string, parent: string | null): Promise<string> => db.call<{ topicId: string }>(parent ? "studio_create_knowledge_topic" : "studio_create_knowledge_subject",
    parent ? { p_location: loc, p_app: "substo", p_user: actor, p_request: crypto.randomUUID(), p_subject: subject, p_parent: parent, p_name: name }
      : { p_location: loc, p_app: "substo", p_user: actor, p_request: crypto.randomUUID(), p_name: name, p_template: "product", p_lenses: ["feature"] }).then(row => row.topicId);
  const subject = await created("Product", null);
  const focus = await created("Knowledge", subject), review = await created("Review and control", focus), sources = await created("Sources", focus);
  const outside = await created("Pricing", subject);
  const record = crypto.randomUUID();
  await client.$executeRaw`INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id) VALUES (${loc},${record}::uuid,'reference','Fixture','{}',${actor})`;
  await client.$executeRaw`INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES (${loc},${record}::uuid,'{"id":"x","title":"Fixture"}',1,1)`;
  const save = (topic: string, statement: string) => client.$executeRaw`INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,subject_id,status,statement,payload,lens,authority)
    VALUES (${loc},gen_random_uuid(),${record}::uuid,${topic}::uuid,${subject}::uuid,'approved',${statement},'{"kind":"claim"}','how_to','internal')`;
  await save(review, "Proposed changes arrive in Updates, where you keep, edit or skip each one.");
  await save(sources, "A subject learns only from the sources you add.");
  await save(outside, "Pricing is shown per seat.");
  // Search only returns cited takeaways.
  await client.$executeRaw`INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
    SELECT i.location_id,gen_random_uuid(),i.id,i.source_id,jsonb_build_object('quote','sources you add','source_version',r.version::text),'internal'
    FROM studio.studio_knowledge_insights i JOIN studio.studio_records r ON r.location_id=i.location_id AND r.id=i.source_id WHERE i.location_id=${loc}`;
  await client.$executeRaw`INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,stale,stale_since) VALUES
    (${loc},${subject}::uuid,'A product','What the product is and who it is for.','Brief',false,NULL)`;

  // The focused topic itself holds no takeaway, so only its subtree can show what is known.
  const focused = await loadComparisonContext(db, loc, subject, focus, ["Updates are reviewed in place"]);
  assert.deepEqual(focused.current.map(item => item.statement).sort(), [
    "A subject learns only from the sources you add.", "Proposed changes arrive in Updates, where you keep, edit or skip each one."]);
  assert.deepEqual(focused.current.find(item => item.topicId === review)?.topic, ["Knowledge", "Review and control"]);
  assert.deepEqual(focused.subtopics.map(item => item.path.join(" › ")), ["Knowledge", "Knowledge › Review and control", "Knowledge › Sources"]);
  assert.match(focused.overview, /Subject: A product\. What the product is/);
  assert.ok(focused.current.every(item => /^[1-9]\d*$/.test(item.version)));

  // With nothing focused the whole subject is the scope; a takeaway outside the focus never leaks into a focused run.
  assert.equal((await loadComparisonContext(db, loc, subject, null, [])).current.length, 3);
  assert.ok(!focused.current.some(item => item.topicId === outside));
  // Wording matches come first when the budget is tight.
  const ranked = await loadComparisonContext(db, loc, subject, focus, ["sources you add"]);
  assert.equal(ranked.current[0].topicId, sources);
  assert.deepEqual(await db.rows(Prisma.sql`SELECT 1 WHERE false`), []);
});
