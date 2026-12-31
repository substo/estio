import { inquiryRef, inquiryAnswers, inquiryView } from "./chat-inquiry";
import { lookupProduct } from "./owner-lookup-api";
import type { Workflow } from "./chat-task";
import { z } from "zod";
import { libraryCheck, matchesLibraryRule } from "./library-check-api";
import { separatePublicationHead, failedReleaseHead, unconfirmedPushHead, unconfirmedReleaseHead, preferences, taskCommand, route, workflow, revision, verificationChecksLimit } from "./chat-task";
import { id, productName } from "./contract";
import { briefingLimits, chatBriefingQuery } from "./briefing-query";

const uuid = z.string().uuid().regex(/^[a-f0-9-]+$/);
const edition = z.enum(["estio", "substo"]);
export function askLaunchTitle(conversation:string) { return "DearBuild · " + conversation.slice(0,8); }
// Only the Mac reports command access. Neither task commands nor saved
// browser preferences accept this field.
export const taskAccess = z.enum(["approval-required", "full-access"]);
export type TaskAccess = z.infer<typeof taskAccess>;
export const settlementHeader="x-dearbuild-thread-settlement";
export const reopenHeader="x-dearbuild-reopen-thread";
export const settlementDetailHeader="x-dearbuild-settlement-detail";
export const settlementHold=z.enum(["pinned","snoozed","waiting","busy"]);
export type SettlementHold=z.infer<typeof settlementHold>;
export const taskAccessHeader = "x-dearbuild-task-access";
export const fullRequestHeader = "x-dearbuild-full-request";
export const chatModel = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/);
export const chatProduct = z.object({ id, revision: z.number().int().positive().max(2147483647) }).strict();
// A conflict can point to an existing owner task. It is never a send receipt.
export const existingTask = z.object({
  error: z.literal("existing-task"), attempt: uuid, threadId: uuid, firstTurn: uuid,
  app: edition, product: chatProduct.nullable(), mode: z.enum(["review", "auto"]),
}).strict();
export type ExistingTask = z.infer<typeof existingTask>;
export const chooseProductHeader = "x-dearbuild-choose-product";
export const chooseProductConflict = z.object({
  error: z.literal("choose-product"), attempt: uuid, threadId: uuid, app: edition,
}).strict();

export function scopeBeforePlanning(input: Extract<ChatRequest, { action: "send" }>) {
  return input.task?.stage === "plan" && input.task.options.mode === "auto" &&
    !input.previous && !input.product && !input.fromChat && !input.fromFiling;
}
// Keep case, indentation inside the request, and punctuation significant.
export function taskWording(text: string) {
  return text.replace(/\r\n/g, "\n").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
}
const prose = (limit: number) => z.string().max(limit).refine(s => !!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s));
const question = chatBriefingQuery.shape.question;
// The dashboard must still be watching when the Mac receives a late question.
export const chatRunWindow = (task:boolean) => (task ? 90 : 12) * 60_000;
export const chatAnswerLimit = 32000;
export const chatAnswer = prose(chatAnswerLimit);
// The browser shows exactly the excerpt the planner can receive. Keep the
// source bounded even when an answer is longer than a complete T3 prompt.
export function researchExcerpt(answer: string) {
  return Array.from(answer.trim()).slice(0, 2400).join("");
}
const fromChat = z.object({ threadId:uuid, turnId:uuid, excerpt:prose(4800) }).strict();
// These defaults never authorize work. The command still carries a fresh
// selection for the owner, model, approval and optional branch push.
export const taskDefaults = z.object({
  mode:z.enum(["ask","review","auto"]), models:preferences, independent:z.boolean(),
  maxSteps:z.number().int().min(1).max(6), chatModel:chatModel.nullable(),
}).strict();
const settingsVersion = z.string().regex(/^[a-f0-9]{64}$/);
export type TaskDefaults = z.infer<typeof taskDefaults>;
const browse = z.object({
  product: chatProduct.optional(),
  action: z.literal("browse"), kind: z.enum(["active", "chats", "product-tasks", "settlement"]), app: edition.nullable(),
  before: z.object({ updated: z.string().datetime({precision:3}), id: uuid }).strict().nullable(),
}).strict();
export type BrowseChats = z.infer<typeof browse>;
// 28 pages of 24 cover 512 actions, 128 releases, 2 earlier records
// and up to 30 reviewed edits. The release catalog test checks this bound.
const historyIndex = z.number().int().min(0).max(27);
const changeRequest = z.object({
  grouping:z.union([z.literal("threads"),uuid]).optional(),
  product: chatProduct.optional(),
  action:z.literal("changes"), app:edition.nullable(), index:historyIndex, version:settingsVersion.nullable(),
}).strict();
export type ChangeRequest = z.infer<typeof changeRequest>;
export const selectionMessage = "Use the selected product for my original request. Prepare a new plan for review.";
export const revisionMessage = "Use the updated product for my original request.";
export function updateProductMessage(previous:number,current:number) {
  return revisionMessage + " Replace revision " + previous + " with revision " + current +
    ". Recheck the current guidance and prepare a new plan for review. Do not edit.";
}
export function needsProduct(w: Workflow | null | undefined) {
  return w?.stage === "plan" && !!w.result && w.guidance?.match === "none" &&
    (w.guidance.review || !!w.result.question);
}

export const chatRequest = z.discriminatedUnion("action", [
  browse, changeRequest,
  z.object({ action: z.literal("list"), preferences:z.literal(true).optional() }).strict(),
  z.object({ action:z.literal("save-preferences"), version:settingsVersion, settings:taskDefaults }).strict(),
  z.object({ action:z.literal("reopen-thread"),threadId:uuid,turnId:uuid }).strict(),
  z.object({ action:z.literal("settle-task"),threadId:uuid,turnId:uuid }).strict(),
  z.object({ action: z.literal("read"), threadId: uuid }).strict(),
  z.object({ action: z.literal("cancel"), threadId: uuid, turnId: uuid }).strict(),
  z.object({ action: z.literal("answer-question"), threadId: uuid, turnId: uuid,
    ref: inquiryRef, answers: inquiryAnswers }).strict(),
  z.object({ action: z.literal("interrupt"), threadId: uuid, turnId: uuid }).strict(),
  z.object({ action: z.literal("pause"), threadId: uuid, turnId: uuid }).strict(),
  z.object({ action: z.literal("decline"), threadId: uuid, turnId: uuid, head: revision }).strict(),
  z.object({ action: z.literal("close-request"), threadId: uuid, turnId: uuid, head: revision.nullable() }).strict(),
  z.object({ action: z.literal("finish-local"), threadId: uuid, turnId: uuid, head: revision }).strict(),
  z.object({ action: z.literal("finish-branch"), threadId: uuid, turnId: uuid, head: revision }).strict(),
  z.object({ action: z.literal("close-failed"), threadId: uuid, turnId: uuid, head: revision,
    stage: z.enum(["implement","verify"]) }).strict(),
  z.object({
    action: z.literal("send"), task: taskCommand.optional(), threadId: uuid, turnId: uuid, previous: uuid.nullable(),
    defaultsVersion: settingsVersion.optional(),
    chooseProduct: lookupProduct.optional(), question, app: edition, product: chatProduct.nullable(), model: chatModel, fromChat:fromChat.optional(), fromFiling:uuid.optional(),
  }).strict(),
]).refine(input => !(input.action === "changes" || input.action === "browse") || !input.product ||
  (!!input.app && (input.action !== "browse" || (input.kind !== "active" && input.kind !== "settlement"))))
.refine(input => input.action !== "browse" || input.kind !== "product-tasks" || !!input.product)
.refine(input=>input.action !== "changes" || (input.index === 0) === (input.version === null))
.refine(input => input.action !== "send" || !input.defaultsVersion ||
  (!input.previous && input.task?.stage === "plan" && input.task.options.mode === "auto"))
.refine(input => input.action !== "send" || !input.chooseProduct ||
  (input.previous && !input.product && !input.fromChat && !input.fromFiling &&
   input.task?.stage === "plan" && input.task.reviseFrom && !input.task.scopeReview &&
   input.task.options.mode === "review" && !input.task.options.push &&
   (input.chooseProduct.app === "both" || input.chooseProduct.app === input.app)))
.refine(input => input.action !== "send" || !input.fromFiling ||
  (!input.fromChat && input.app === "estio" && input.product && input.previous === null &&
   input.task?.stage === "plan" && !input.task.reviseFrom && input.task.planner === true &&
   input.task.options.mode === "review" && input.task.options.execution === "adaptive" && !input.task.options.push))
.refine(input => input.action !== "send" || !input.fromChat ||
  (input.previous === null && input.threadId !== input.fromChat.threadId && input.task?.stage === "plan" &&
   !input.task.reviseFrom && input.task.options.mode === "review" && input.task.options.execution === "adaptive" &&
   !input.task.options.push));
// Read capability only. Keep the strict JSON body compatible across slot switches.
export const releaseReadHeader = "x-dearbuild-release-read";
// Opt in separately. Older dashboards reject unknown summary fields.
export const analysisStatusHeader = "x-dearbuild-analysis-status";
export const freshnessHeader = "x-dearbuild-relay-freshness";
export const activityHeader = "x-dearbuild-chat-activity";
export const scopeReviewHeader = "x-dearbuild-scope-review";
export const scopeMessage = "For this task I reviewed the shared and edition rules together. Apply all of them. " +
  "Neither takes precedence. If they conflict, stop and explain why. Revise the plan only and wait for my approval.";
export const relatedWorkHeader = "x-dearbuild-related-work";
export const inclusionHeader = "x-dearbuild-release-inclusion";
export const pushPublicationHeader = "x-dearbuild-push-publication";
export const handoffReviewHeader = "x-dearbuild-handoff-review";
export const reviewedEditHeader = "x-dearbuild-reviewed-edit";
export const releaseGapsHeader = "x-dearbuild-release-gaps";
// Only report the boundary reached. Do not send file, process or server diagnostics.
const releaseGaps = z.object({
  releases: z.enum(["limit","timeout","gap","unavailable"]).optional(),
  commits: z.enum(["current","earlier","limit","timeout"]).optional(),
  tasks: z.enum(["summary","history"]).optional(),
}).strict().refine(g => !!(g.releases || g.commits || g.tasks) &&
  !(g.releases === "unavailable" && g.commits));
export type ReleaseGaps = z.infer<typeof releaseGaps>;
export const linkedCommitsHeader = "x-dearbuild-linked-commits";
const count = z.number().int().min(0).max(2147483647);
export const linkedCommits = z.object({
  included: count, excluded: count, unknown: count,
}).strict().refine(c => {
  const total = c.included + c.excluded + c.unknown;
  return total > 0 && total <= 2147483647;
});
export const relatedCounts = z.object({
  plan: count, implement: count, verify: count, push: count, ship: count, review: count,
  earlierRevision: count,
}).strict().refine(c => {
  const total = c.plan + c.implement + c.verify + c.push + c.ship + c.review;
  return total <= 2147483647 && total > 0 && c.earlierRevision <= total;
});
export type ChatRequest = z.infer<typeof chatRequest>;
// Only verified differences from the latest read. Never include a task ID,
// question, prompt or internal freshness hash from a different conversation.
const contextChange = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("build")}).strict(),
  z.object({kind:z.literal("guidance")}).strict(),
  z.object({kind:z.literal("commits"), before:linkedCommits.nullable(), now:linkedCommits.nullable()}).strict(),
  z.object({kind:z.literal("tasks"), before:relatedCounts.nullable(), now:relatedCounts.nullable()}).strict(),
]).refine(change => !("before" in change) || JSON.stringify(change.before) !== JSON.stringify(change.now));
export type ContextChange = z.infer<typeof contextChange>;
const cited = z.object({recordId:id, revision:z.number().int().positive()}).strict();
export const chatGuidance = z.object({
  related: relatedCounts.optional(),
  commits: linkedCommits.optional(),
  check:libraryCheck.optional(),
  name:productName, id, revision:z.number().int().positive(), match:z.enum(["explicit","advisory"]),
  app:edition,
  rules:z.array(z.object({
    app:z.enum(["estio","substo","both"]), kind:z.enum(["decision","goal"]), text:prose(8192),
    decision:cited, feedback:cited,
  }).strict()).max(16)
}).strict().refine(value => (!!value.rules.length || !!value.related || !!value.commits) &&
  value.rules.every(rule => rule.app === value.app || rule.app === "both") &&
  (!value.check || (value.id==="pilot-20261220-studio-source-import" && value.check.edition===value.app &&
    value.rules.filter(rule => matchesLibraryRule(value.check!,rule)).length===1)));
// Accept the server's briefing block only. Keep the same subject, edition and
// citation checks in the owner's T3 preview and in saved chat answers.
export function projectedGuidance(line:string, app:"estio"|"substo", project:string,
  related?:z.infer<typeof relatedCounts>, commits?:z.infer<typeof linkedCommits>) {
  try {
    const {subject,scopes,match,release} = JSON.parse(line);
    if (subject?.app !== app || !Array.isArray(scopes)) return;
    const rules = [];
    for (const scope of scopes) {
      for (const {kind,text,citation,feedbackCitation} of scope.accepted) {
        if (![citation,feedbackCitation].every(ref => ref.projectId === project &&
            ref.subjectId === subject.id && ref.app === scope.app)) return;
        rules.push({kind,text,app:scope.app,
          decision:{recordId:citation.recordId,revision:citation.revision},
          feedback:{recordId:feedbackCitation.recordId,revision:feedbackCitation.revision}});
      }
    }
    return chatGuidance.parse({related,commits,check:release?.status==="sampled" ? release : undefined,name:subject.name,id:subject.id,revision:subject.revision,app,match,rules});
  } catch { return; }
}

const askInput = z.object({ waiting:z.literal(true), inquiry:inquiryView.optional() }).strict();
const turn = z.object({
  retryFullRequest:z.literal(true).optional(),
  scopeReview:z.object({
    version:z.string().regex(/^[0-9a-f]{64}$/), reasons:z.array(prose(8192)).min(2).max(16),
  }).strict().optional(),
  change:contextChange.optional(),
  askInput:askInput.optional(),
  canReplan: z.literal(true).optional(),
  canReapprove:z.literal(true).optional(),
  guidance:chatGuidance.optional(),
  id: uuid, workflow: workflow.optional(), question, answer: chatAnswer.nullable(), created: z.string().datetime(),
  status: z.enum(["queued", "sending", "answered", "uncertain", "blocked"]),
}).strict().refine(t => (t.status === "answered") === (t.answer !== null) &&
  (!t.canReapprove || (t.status==="blocked" && !t.canReplan && !t.workflow?.result &&
    (t.workflow?.stage==="push" || t.workflow?.stage==="ship"))) &&
  (!t.scopeReview || (t.status==="answered" && t.workflow?.stage==="plan" && !!t.workflow.result &&
    t.workflow.guidance?.review && !t.workflow.guidanceChanged && !t.workflow.declined &&
    t.guidance?.match==="explicit" && t.workflow.guidance.match==="explicit" &&
    t.guidance.rules.length===t.scopeReview.reasons.length && t.guidance.rules.length===t.workflow.guidance.count &&
    t.guidance.rules.some(r=>r.app==="both") && t.guidance.rules.some(r=>r.app===t.guidance?.app))) &&
  (!t.change || (t.status === "answered" && t.workflow?.guidanceChanged && !!t.workflow.result && t.workflow.stage !== "ship")) &&
  (!t.askInput || (!t.workflow && t.status === "sending")) &&
  (!t.retryFullRequest || (t.question.length > briefingLimits.questionCodeUnits && t.status === "answered" &&
    t.workflow?.stage==="plan" && t.workflow.result?.ok && t.workflow.guidance?.match==="none" &&
    t.workflow.guidance.review && !t.workflow.declined && !t.workflow.cancelled && !t.workflow.guidanceChanged)));
const summary = z.object({
  settled: z.literal(true).optional(),
  t3Status: z.union([settlementHold,z.enum(["pending","review","available"])]).optional(),
  pending: z.enum(["active", "delayed"]).optional(),
  productRevision: chatProduct.shape.revision.optional(),
  askWaiting:z.enum(["answer","native","submitted"]).optional(),
  id: uuid, title: z.string().min(1).max(200), app: edition, productId: id.nullable(),
  task: z.object({ label: prose(100), state: z.enum(["attention","running","done"]),
    awaitingPublication: z.literal(true).optional(),
  }).strict().refine(task => !task.awaitingPublication || task.state === "running").optional(),
  model: chatModel, updated: z.string().datetime(),
}).strict().refine(row => !row.productRevision || !!row.productId);
const inclusion = z.object({
  kind:z.enum(["excluded","restored"]), previous:revision, revision, at:z.string().datetime(),
}).strict().refine(value => value.previous !== value.revision);
export type InclusionChange = z.infer<typeof inclusion>;
function validInclusion(move:InclusionChange, head:string, at:string, current:boolean | undefined) {
  return current === (move.kind === "restored") && Date.parse(move.at) >= Date.parse(at) &&
    (move.kind === "restored" ? move.previous : move.revision) !== head;
}
const change = z.object({
  priorEdits:z.number().int().positive().max(512).optional(),
  inclusion:inclusion.optional(),
  reviewedEdit:z.literal(true).optional(),
  product: chatProduct.optional(),
  thread: uuid.nullable(), app: z.enum(["estio","substo","both","platform"]),
  serving: z.boolean().optional(), publishedIn: revision.optional(), at: z.string().datetime(), revision,
  what: prose(500), why: prose(500), how: prose(500), checks: prose(500),
  verification: z.object({outcome:z.enum(["passed","failed","unconfirmed"]), checks:prose(verificationChecksLimit)}).strict().optional(),
  state: z.enum(["committed", "pushed", "requested", "published"]),
}).strict().refine(c => !c.verification || (!!c.thread && (c.app==="estio" || c.app==="substo")))
  .refine(c => !c.reviewedEdit || (c.thread === null && !c.product && c.app !== "platform" &&
    !!c.publishedIn && c.state === "published"))
  .refine(c => !c.inclusion || (!!c.publishedIn && c.state === "published" &&
    (c.reviewedEdit || (!!c.thread && (c.app === "estio" || c.app === "substo"))) &&
    validInclusion(c.inclusion,c.revision,c.at,c.serving)));
export const chatSnapshot = z.object({
  relayRemainingMs: z.number().int().min(0).max(45000).optional(),
  newTaskAccess: taskAccess.optional(),
  history: z.object({product:chatProduct.optional(), app:edition.nullable(), index:historyIndex, version:settingsVersion, more:z.boolean()}).strict().optional(),
  page: z.object({ request: browse, more: z.boolean() }).strict().optional(),
  preferences:z.object({version:settingsVersion, settings:taskDefaults.nullable()}).strict().optional(),
  directOnly: z.literal(true).optional(),
  routes: z.array(route).max(6).optional(),
  releaseHistoryPartial: z.literal(true).optional(),
  releaseGaps: releaseGaps.optional(),
  changes: z.array(change).max(24).optional(),
  relayIssue: z.enum(["upgrade","analysis"]).optional(),
  busy: z.literal(true).optional(), online: z.boolean(), models: z.array(chatModel).max(16), threads: z.array(summary).max(50),
  thread: z.object({
    settlement:z.enum(["available","pending","settled","review"]).optional(),
    settlementHold:settlementHold.optional(),
    reopen:z.enum(["available","pending","open","review"]).optional(),
    taskAccess: taskAccess.optional(),
    productOutdated: z.literal(true).optional(),
    id: uuid, turns: z.array(turn).min(1).max(50),
    publication: z.object({ head:revision, revision, at:z.string().datetime(),
      included:z.enum(["yes","no","unknown"]), inclusion:inclusion.optional() }).strict()
      .refine(p => !p.inclusion || (p.included !== "unknown" &&
        validInclusion(p.inclusion,p.head,p.at,p.included === "yes"))).optional(),
  }).strict().refine(value => {
    if (value.reopen) {
      const turn=value.turns.at(-1);
      if (value.settlement || value.publication || value.turns.length<2 || turn?.status!=="blocked" ||
          !turn.workflow || turn.workflow.cancelled || turn.workflow.declined || turn.workflow.result) return false;
    }
    if (value.settlementHold && value.settlement!=="review") return false;
    if (value.turns.length !== 1 && value.turns.some(t => t.retryFullRequest)) return false;
    if (value.taskAccess && value.turns.some(turn => !turn.workflow)) return false;
    if (value.turns.slice(0,-1).some(turn => turn.change || turn.canReapprove)) return false;
    if (value.publication && value.turns.at(-1)?.canReapprove) return false;
    if (!value.publication) return true;
    const latest = value.turns.at(-1);
    if (latest?.status === "answered" && latest.workflow?.stage === "ship" && latest.workflow.result?.ok === false)
      return failedReleaseHead(value.turns) === value.publication.head;
    if (latest?.status === "uncertain")
      return (unconfirmedReleaseHead(value.turns) ?? unconfirmedPushHead(value.turns)) === value.publication.head;
    if (latest?.workflow?.stage === "push" || latest?.status === "blocked")
      return separatePublicationHead(value.turns) === value.publication.head;
    return latest?.status === "answered" && latest.workflow?.stage === "ship" &&
      latest.workflow.result?.ok && latest.workflow.head === value.publication.head;
  }).nullable(),
}).strict().refine(data=>!data.newTaskAccess || (data.online && !!data.routes?.length && !data.relayIssue))
.refine(data=>!data.releaseGaps || (!!data.releaseHistoryPartial && !!data.changes &&
  (!data.releaseGaps.tasks || data.releaseGaps.tasks === (data.history ? "history" : "summary"))))
.refine(data=>!data.history || (!data.page && data.thread === null && !data.threads.length &&
  !!data.changes && (!data.history.more || data.changes.length === 24) && (!data.history.index || !!data.changes.length) &&
  data.changes.every(row=>!data.history!.app || row.app==="both" || row.app===data.history!.app)))
.refine(data => {
  const request = data.page?.request;
  if (request?.kind === "settlement") {
    if (request.product || data.thread || data.changes || !data.routes ||
        data.threads.some(row => !row.t3Status || row.task?.state !== "done" || row.pending || row.askWaiting ||
          (request.app && row.app !== request.app))) return false;
  } else if (data.threads.some(row => row.t3Status)) return false;
  if (request?.kind === "product-tasks" && (!request.product || !data.routes ||
      data.threads.some(row => !row.task || row.task.state === "done"))) return false;
  if (request?.product && (!request.app || request.kind === "active" || data.thread || data.changes ||
      data.threads.some(row => row.app !== request.app || row.productId !== request.product!.id ||
        !row.productRevision || row.productRevision > request.product!.revision))) return false;
  const filter = data.history?.product;
  return !filter || (!!data.history?.app && !!data.changes && data.changes.every(row =>
    !!row.thread && row.app === data.history!.app && row.product?.id === filter.id && row.product.revision <= filter.revision));
});
export type ChatSnapshot = z.infer<typeof chatSnapshot>;
