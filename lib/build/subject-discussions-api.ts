import { z } from "zod";
import { id } from "./contract";
import { overviewTarget } from "./product-overview-api";

export const ownerDiscussionsRequest = z.object({
  action: z.literal("discussions"), target: overviewTarget,
}).strict();
export type OwnerDiscussionsRequest = z.infer<typeof ownerDiscussionsRequest>;

// Talk interprets job: as a command. Never send a mirror or a thread locator.
export const planningId = id.refine(value =>
  !/^(?:execution-|job:|external-t3:|thread:)|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i.test(value));
export const discussionLimit = 8;
const item = z.object({
  talkId: planningId, updatedAt: z.string().datetime({ precision: 3 }),
  subjectRevision: overviewTarget.shape.revision, review: z.boolean(),
}).strict();

// Compare target with the live Product selection as well. A verified link
// establishes neither completeness nor permission to continue the discussion.
export const ownerDiscussions = z.object({
  target: overviewTarget, status: z.enum(["unknown", "verified", "review"]),
  truncated: z.boolean(), items: z.array(item).max(discussionLimit),
}).strict().refine(({ target, status, truncated, items }) => {
  if (status !== "review" && (truncated || items.some(i => i.review) ||
      (status === "verified") !== (items.length > 0))) return false;
  return new Set(items.map(i => i.talkId)).size === items.length && items.every((i, index) => {
    const previous = items[index - 1];
    return (i.subjectRevision === target.revision || (i.review && i.subjectRevision < target.revision)) &&
      (!previous || previous.updatedAt > i.updatedAt ||
        (previous.updatedAt === i.updatedAt && previous.talkId < i.talkId));
  });
});
export type OwnerDiscussions = z.infer<typeof ownerDiscussions>;
