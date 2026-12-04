import "server-only";
import { Prisma } from "@prisma/client";
import type { KnowledgeTopicNode } from "./knowledge-base";
import { listKnowledgeUpdateCards } from "./knowledge-screens-data";
import { canEditUpdate, topicOptions } from "./knowledge-screens-presenter";
import { inlineUpdateHref, type InlineUpdate } from "./knowledge-inline-updates-policy";
import { studioDb } from "./studio-db";

/** Pending updates of one subject, ordered by where they sit in the topic tree. */
export async function listInlineUpdates(locationId: string, subjectId: string, tree: KnowledgeTopicNode): Promise<{ items: InlineUpdate[]; hasNext: boolean } | null> {
  const result = await listKnowledgeUpdateCards(locationId, { subjectId, status: "proposed" });
  if (!result) return null;
  const options = topicOptions(tree);
  const targets = result.items.flatMap(({ update }) => update.target_insight_id ? [update.target_insight_id] : []);
  const targetTopics = targets.length ? new Map((await studioDb.rows<{ id: string; topicId: string | null }>(Prisma.sql`
    SELECT id,topic_id AS "topicId" FROM studio.studio_knowledge_insights
    WHERE location_id=${locationId} AND id=ANY(${targets}::uuid[])`)).map(row => [row.id, row.topicId])) : new Map<string, string | null>();
  const byId = new Map(options.map(({ node, path }) => [node.id, { node, path }]));
  const byPath = new Map(options.map(({ node, path }) => [path.join("\u0000"), node.id]));
  const order = new Map(options.map(({ node }, index) => [node.id, index]));
  const items = result.items.map(({ update, evidence, before, after }): InlineUpdate => {
    const targetTopic = update.target_insight_id ? targetTopics.get(update.target_insight_id) : null;
    const candidate = [update.topic_id, targetTopic, byPath.get(update.proposed_topic_path.join("\u0000"))].find(id => id && byId.has(id));
    const topicId = candidate ?? subjectId;
    return {
      id: update.id, action: update.action, topicId, topicName: byId.get(topicId)?.node.name || "Overview",
      targetInsightId: update.target_insight_id, before, after, evidence, reasoning: update.reasoning,
      unconfirmed: Boolean(update.unconfirmed), authority: update.authority, lens: update.proposed_lens,
      canEdit: canEditUpdate(update), href: inlineUpdateHref(subjectId, topicId, update.id),
    };
  });
  items.sort((a, b) => (order.get(a.topicId) ?? 0) - (order.get(b.topicId) ?? 0));
  return { items, hasNext: result.hasNext };
}
