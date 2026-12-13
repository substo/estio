import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "./db";

const url = process.env.STUDIO_TEST_DATABASE_URL;
if (!url || !new URL(url).searchParams.get("host")?.includes("estio-studio-test.")) {
  throw new Error("Run the outline test through the disposable Studio AI routing suite.");
}
const client = new PrismaClient({ datasources: { db: { url } } });
const db = createStudioDb(client);
after(() => client.$disconnect());
mock.module("server-only", { namedExports: {} });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: db } });
mock.module(new URL("./access.ts", import.meta.url).href, { namedExports: {
  getStudioAccess: async (locationId: string) => ({ locationId, app: "substo", role: "ADMIN", userId: "kb-active-owner" }),
} });

test("the home reads the latest changes and counts, and the review reads the statement headline and topic", async () => {
  const { listLatestChanges, getV2Change } = await import("./knowledge-v2-review");
  const { listSubjects } = await import("./knowledge-base");
  const locationId = "kb-active-readers";
  const latest = await listLatestChanges(locationId, 10);
  assert.ok(latest.length >= 1);
  assert.ok(latest.every(change => change.subjectName && change.id && !Number.isNaN(Date.parse(change.at))));
  assert.deepEqual([...latest].sort((a, b) => b.at.localeCompare(a.at)).map(change => change.id), latest.map(change => change.id));
  assert.equal(latest.length, new Set(latest.map(change => change.id)).size);
  assert.deepEqual(await listLatestChanges("another-location", 10), []);
  const added = latest.find(change => change.kind === "add" && change.state === "applied");
  assert.ok(added);
  assert.equal(added.headline, "Supported change");
  assert.ok(added.text);
  const change = await getV2Change(locationId, added.subjectId, added.id);
  assert.equal(change?.headline, "Supported change");
  assert.equal(change?.topicName, added.topicName);
  const waiting = latest.find(item => item.state === "pending");
  if (waiting) {
    const open = await getV2Change(locationId, waiting.subjectId, waiting.id);
    assert.equal(open?.state, "pending");
    assert.equal(open?.topicName, waiting.topicName);
  }
  const subjects = await listSubjects(locationId);
  assert.ok(subjects && subjects.length >= 1 && subjects.every(subject => Number.isInteger(subject.topicCount) && Number.isInteger(subject.sourceCount)));
  assert.ok(subjects.some(subject => subject.topicCount >= 1));
});

test("the subject outline reads an automatic paste and removes it after Undo", async () => {
  const { listSubjectTakeaways } = await import("./knowledge-screens-data");
  const locationId = "kb-active-readers";
  const statement = "Obsidian archives keep quarterly snapshots.";
  const added = await db.one<{ id: string; receiptId: string; subjectId: string; topicId: string }>(Prisma.sql`
    SELECT h.id,h.subject_id AS "subjectId",h.topic_id AS "topicId",c.idempotency_key AS "receiptId"
    FROM studio.studio_knowledge_statement_heads h
    JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id::text)=(h.location_id,h.payload->>'changeId')
    WHERE h.location_id=${locationId} AND h.statement=${statement} AND c.mode='auto'`);
  assert.ok(added);
  const outline = await listSubjectTakeaways(locationId, added.subjectId, added.topicId, undefined, 0);
  const item = outline?.takeaways.find(row => row.id === added.id);
  assert.equal(item?.statement, statement);
  assert.equal(item?.outline?.headline, "Supported change");
  assert.equal(item?.evidence[0]?.title, "Pasted text");
  assert.equal(item?.evidence[0]?.citation.quote, statement);
  assert.deepEqual((await listSubjectTakeaways("another-location", added.subjectId, added.topicId, undefined, 0))?.takeaways, []);
  const undone = await db.call<{ outcome: string }>("studio_undo_knowledge_update", {
    p_location: locationId, p_app: "substo", p_user: "kb-active-owner", p_request: crypto.randomUUID(), p_update: added.receiptId,
  });
  assert.equal(undone.outcome, "undone");
  const afterUndo = await listSubjectTakeaways(locationId, added.subjectId, added.topicId, undefined, 0);
  assert.ok(afterUndo && !afterUndo.takeaways.some(row => row.id === added.id));
});
