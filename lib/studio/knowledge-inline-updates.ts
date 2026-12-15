import "server-only";
import { Prisma } from "@prisma/client";
import type { KnowledgeTopicNode } from "./knowledge-base";
import { listKnowledgeUpdateCards, type KnowledgeUpdateCard } from "./knowledge-screens-data";
import { canEditUpdate, topicOptions } from "./knowledge-screens-presenter";
import { summarisePassage, type InlineUpdate, type UpdateLevels } from "./knowledge-inline-updates-policy";
import { cleanPreparedReadingLevels, cleanReadingLevels } from "./knowledge-reading-levels-policy";
import { studioDb } from "./studio-db";
import { resolveSubjectTopic } from "./knowledge-topic-structure";
import { getV2Change } from "./knowledge-v2-review";
import type { V2Change } from "./knowledge-v2-review-policy";

/** A Knowledge v2 change opened in place. Its ID is the saved receipt ID that Keep, Skip and Undo take. */
export type V2ReviewDetail = { v2: V2Change; update: { id: string; topicId: string }; subjectId: string; subjectName: string; card?: undefined };
export type LegacyReviewDetail = { update: InlineUpdate; subjectId: string; subjectName: string; card: KnowledgeUpdateCard; v2?: undefined };

/** One update of a subject, read with its saved text, the bullets written with it and where it lands. Null when it is gone or not yours. */
export async function getInlineUpdate(locationId: string, updateId: string, subject: { id: string; name: string; tree: KnowledgeTopicNode }, v2?: boolean): Promise<LegacyReviewDetail | V2ReviewDetail | null> {
  const change = v2 === false ? null : await getV2Change(locationId, subject.id, updateId);
  if (change) return { v2: change, update: { id: change.id, topicId: change.topicId }, subjectId: subject.id, subjectName: subject.name };
  if (v2) return null;
  const found = await listKnowledgeUpdateCards(locationId, { updateId, subjectId: subject.id, legacyReview: true });
  const card = found?.items[0];
  if (!card || card.update.subject_id !== subject.id) return null;
  const mapped = await inlineUpdatesFromCards(locationId, subject.id, subject.tree, { items: [card], hasNext: false });
  return mapped.items[0] ? { update: mapped.items[0], subjectId: subject.id, subjectName: subject.name, card } : null;
}

/** The updates of one subject as in-place review cards, ordered by where they sit in the topic tree. */
export async function inlineUpdatesFromCards(locationId: string, subjectId: string, tree: KnowledgeTopicNode, result: { items: KnowledgeUpdateCard[]; hasNext: boolean }): Promise<{ items: InlineUpdate[]; hasNext: boolean }> {
  const options = topicOptions(tree);
  const byId = new Map(options.map(({ node, path }) => [node.id, { node, path }]));
  const byPath = new Map(options.map(({ node, path }) => [path.join("\u0000"), node.id]));
  const order = new Map(options.map(({ node }, index) => [node.id, index]));
  const former = [...new Set(result.items.flatMap(({ update }) => update.topic_id && !byId.has(update.topic_id) ? [update.topic_id] : []))];
  const resolved = new Map(await Promise.all(former.map(async id => [id, await resolveSubjectTopic(locationId, subjectId, id)] as const)));
  const resolve = ({ update, target }: (typeof result.items)[number]) => {
    const targetTopic = target?.topicId;
    return [update.topic_id && (resolved.get(update.topic_id) ?? update.topic_id), targetTopic, byPath.get(update.proposed_topic_path.join("\u0000"))].find(id => id && byId.has(id)) ?? subjectId;
  };
  // What a new takeaway would sit beside: the saved text already in its topic, in the order the outline shows it.
  const addTopics = [...new Set(result.items.flatMap(card => card.update.action === "add" ? [resolve(card)] : []))];
  const saved = addTopics.length ? await studioDb.rows<{ topicId: string; statement: string }>(Prisma.sql`
    SELECT topic_id AS "topicId",statement FROM studio.studio_knowledge_statement_heads
    WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid AND status='approved' AND superseded_by IS NULL AND topic_id=ANY(${addTopics}::uuid[])
    ORDER BY valid_from DESC NULLS LAST,id`) : [];
  const existing = new Map<string, string[]>();
  for (const row of saved) existing.set(row.topicId, [...existing.get(row.topicId) ?? [], row.statement]);
  const prepared = new Map<string, UpdateLevels>();
  const levelRows = result.items.length ? await studioDb.rows<{ id: string; written: unknown; current: unknown }>(Prisma.sql`
    SELECT u.id,u.pilot_change#>'{input,levels}' AS written,l.levels AS current
    FROM studio.studio_knowledge_updates u
    LEFT JOIN studio.studio_knowledge_statement_heads l ON l.location_id=u.location_id AND l.id=u.target_insight_id
    WHERE u.location_id=${locationId} AND u.id=ANY(${result.items.map(card => card.update.id)}::uuid[])`) : [];
  for (const row of levelRows) {
    const before = cleanReadingLevels(row.current), proposed = cleanPreparedReadingLevels(row.written);
    prepared.set(row.id, proposed ? { state: "ready", proposed, before, reason: null } : { state: "none", proposed: null, before, reason: null });
  }
  const items = result.items.map((card): InlineUpdate => {
    const { update, evidence, before, after } = card;
    const topicId = resolve(card);
    const change = update.pilot_change;
    return {
      id: update.id, action: update.action, operation: change?.input.operation,
      previousTopicName: change?.before ? byId.get(change.before.topicId)?.node.name : undefined,
      retiring: change?.retiring?.map(section => section.text), linked: change?.linked, topicId, topicName: byId.get(topicId)?.node.name || "Overview",
      path: byId.get(topicId)?.path ?? [], context: update.action === "add" ? (existing.get(topicId) ?? []) : [],
      summary: update.proposed_summary?.trim() || summarisePassage(after ?? before),
      targetInsightId: change?.input.operation === "move" ? null : update.target_insight_id, before, after, evidence, reasoning: update.reasoning,
      unconfirmed: Boolean(update.unconfirmed), authority: update.authority, lens: update.proposed_lens,
      canEdit: canEditUpdate(update),
      ...(prepared.has(update.id) && (update.action === "add" || update.action === "revise") ? { levels: prepared.get(update.id) } : {}),
    };
  });
  items.sort((a, b) => (order.get(a.topicId) ?? 0) - (order.get(b.topicId) ?? 0));
  return { items, hasNext: result.hasNext };
}
