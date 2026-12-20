import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import { id, profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import { historyBytes, maxMessages, talkRunId, threadMessage } from "./talk-history";
import { isPilotRepository, localGit } from "./worker-diagnostics";

const directory = z.string().max(4096).refine(p => path.isAbsolute(p) && path.resolve(p) === p && !/[\x00-\x1f]/.test(p));
const fileId = z.string().regex(/^\d{1,20}:\d{1,20}$/);
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const binding = z.object({
  workerId: id, projectId: z.literal("estio-pilot"), repositoryId: z.literal(inventoryRepository.id),
  repository: z.literal(inventoryRepository.identity), environmentId: id, t3ProjectId: id,
  checkout: directory, checkoutId: fileId, checkoutHead: revision, commonDir: directory, commonId: fileId,
}).strict();
const runId = talkRunId.regex(/^[^\x00-\x1f\x7f]+$/);
const assignment = z.object({
  binding, talkId: id, operation: z.enum(["history", "send", "first"]), threadId: id,
  branch: z.string().regex(/^build\/[a-z0-9-]{1,60}$/), worktreePath: directory, worktreeId: fileId, base: revision,
  profile: profileSpec, latestRunId: runId.nullable(),
}).strict();
const inspection = assignment.extend({
  operation: z.literal("inspect"), latestRunId: runId, assignmentId: id,
  policyRevision: z.number().int().positive().max(2147483647),
  admissionId: id, expiresAtMs: z.number().int().positive().safe(),
});
export type TalkInspection = z.infer<typeof inspection>;
type Assignment = z.infer<typeof assignment> | TalkInspection;
const history = z.object({
  operation: z.literal("history"), talkId: id, threadId: id, limit: z.number().int().min(1).max(maxMessages),
}).strict();
const send = z.object({ operation: z.literal("send"), talkId: id, threadId: id, base: revision, profile: profileSpec }).strict();
const request = z.discriminatedUnion("operation", [
  history, send, send.extend({ operation: z.literal("first"), threadId: z.null() }),
]);

// The caller can select work, never supply its authority. Both readers must load
// current private records independently of poll, reports, CLI results and cwd.
export type TalkAuthority = {
  binding(): unknown;
  assignment(talkId: string): unknown;
};
type Selector = { environmentId: string; projectId: string; threadId: string };

// Required normalized observations for an independent harness. These are NOT
// claimed T3 CLI fields. No content or prompt may enter the metadata operation.
function expected(a: Assignment) {
  const { environmentId, t3ProjectId, checkout } = a.binding;
  const { provider, model, account, billing, options, tools } = a.profile;
  return {
    environmentId, projectId: t3ProjectId, threadId: a.threadId, checkout, worktreePath: a.worktreePath, branch: a.branch,
    providerInstanceId: provider, model, account, billing, options, tools,
    latestRunId: a.latestRunId, activeRunId: null, pendingRequestCount: 0, waitingForInput: false,
    archived: false, settled: false, snoozed: false,
    ...(a.operation === "first" ? { status: "idle", itemCount: 0 } : { status: "completed" }),
  };
}
type Destination = ReturnType<typeof expected>;
export type TalkTransport = {
  metadataOnly(selector: Selector): Promise<unknown>;
  read(target: Destination, limit: number): Promise<{ source: unknown; messages: unknown }>;
  send(target: Destination, prompt: string): Promise<void>;
};

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified Talk destination");
}

// A restored checkout can retain the same name, origin and commit. Compare
// physical identities against the original enrollment, never today's cwd.
function verifyDirectory(root: string, expectedId: string) {
  const info = lstatSync(root, { bigint: true });
  check(info.isDirectory() && realpathSync(root) === root && `${info.dev}:${info.ino}` === expectedId);
}

function verifyGit({ binding: b, worktreePath: tree, worktreeId, branch, base }: Assignment) {
  check(tree !== b.checkout && !tree.startsWith(b.checkout + path.sep));
  verifyDirectory(b.checkout, b.checkoutId);
  verifyDirectory(b.commonDir, b.commonId);
  verifyDirectory(tree, worktreeId);
  for (const [root, head] of [[b.checkout, b.checkoutHead], [tree, base]]) {
    check(isPilotRepository(root));
    check(localGit(root, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "HEAD^{commit}") ===
      `${root}\n${b.commonDir}\n${head}\n`);
  }
  const link = path.join(tree, ".git");
  const admin = localGit(tree, "rev-parse", "--absolute-git-dir").replace(/\n$/, "");
  check(lstatSync(link).isFile() && realpathSync(admin) === admin && path.dirname(admin) === path.join(b.commonDir, "worktrees"));
  const back = path.join(admin, "gitdir");
  const info = lstatSync(back);
  check(info.isFile() && info.size === Buffer.byteLength(link) + 1 && readFileSync(back, "utf8") === link + "\n");
  check(localGit(tree, "symbolic-ref", "HEAD") === `refs/heads/${branch}\n`);
  const records = localGit(b.checkout, "worktree", "list", "--porcelain", "-z").split("\0\0")
    .map(row => row.split("\0")).filter(row => row.includes(`worktree ${tree}`));
  check(records.length === 1 && records[0].includes(`HEAD ${base}`) && records[0].includes(`branch refs/heads/${branch}`));
}

function assigned(local: TalkAuthority, talkId: string, operation: Assignment["operation"]) {
  const raw = local.assignment(talkId);
  const a = operation === "inspect" ? inspection.parse(raw) : assignment.parse(raw);
  check(same(a, raw) && same(a.binding, local.binding()) && a.talkId === talkId && a.operation === operation);
  check(!a.talkId.startsWith("external-t3:") && !a.talkId.startsWith("execution-external-t3:"));
  return a;
}

function checkPlanning(a: Assignment) {
  const p = a.profile;
  check(!a.talkId.startsWith("execution-"));
  check(p.enabled && p.account === "default" && p.taskTypes.includes("review") && p.tools.includes("git-read"));
}

function authorize(local: TalkAuthority, input: z.infer<typeof request>) {
  const a = assigned(local, input.talkId, input.operation);
  check(input.operation === "first"
    ? a.latestRunId === null && a.base === a.binding.checkoutHead
    : a.threadId === input.threadId && a.latestRunId !== null);
  if (input.operation !== "history") {
    checkPlanning(a);
    check(a.base === input.base && same(a.profile, input.profile));
  }
  return a;
}

/** One operation per check. No cached permit or thread creation. The current CLI
 * cannot supply the metadata contract, so the only supplied transport is a test double. */
export async function talkDestination(local: TalkAuthority, raw: unknown, transport?: TalkTransport, preparePrompt?: () => string) {
  if (typeof transport?.metadataOnly !== "function") return { status: "unsupported" } as const;
  let dispatched = false;
  try {
    const input = request.parse(raw);
    check(same(input, raw));
    const a = authorize(local, input);
    const target = expected(a);
    const { environmentId, projectId, threadId } = target;
    const inspect = () => transport.metadataOnly({ environmentId, projectId, threadId });
    function verify(observed: unknown) {
      check(same(observed, target));
      verifyGit(a);
      check(same(authorize(local, input), a));
    }
    verify(await inspect());
    if (input.operation === "history") {
      check(preparePrompt === undefined);
      const result = await transport.read(structuredClone(target), input.limit);
      check(same(result.source, target));
      const messages = z.array(threadMessage).max(input.limit).parse(result.messages);
      check(Buffer.byteLength(JSON.stringify(messages)) <= historyBytes);
      verify(await inspect());
      return { status: "history", messages } as const;
    }
    check(typeof preparePrompt === "function" && typeof transport.send === "function");
    const prompt = preparePrompt();
    check(typeof prompt === "string" && prompt.trim());
    verify(await inspect());
    dispatched = true;
    await transport.send(target, prompt);
    return { status: "submitted" } as const;
  } catch {
    // No raw probe errors, private paths or prompts in worker reports. Never retry.
    return dispatched ? { status: "uncertain" } as const : { status: "denied" } as const;
  }
}

// A startup receipt or a poll is not current inspection permission. The
// independently authenticated admission must cover this exact enrollment.
export type InspectionAuthority = TalkAuthority & { admission(): unknown };
export type InspectionProbe = Pick<TalkTransport, "metadataOnly"> & { capability: "talk-metadata-v1" };

export function currentInspection(local: InspectionAuthority, talkId: string) {
  const a = assigned(local, talkId, "inspect");
  check(a.operation === "inspect" && !/^(?:execution-|job:|external-t3:|thread:)/i.test(a.threadId));
  checkPlanning(a);
  const { admissionId, assignmentId, binding, expiresAtMs, policyRevision } = a;
  check(same(local.admission(), { admissionId, assignmentId, binding, expiresAtMs, policyRevision, operation: "inspect" }));
  check(expiresAtMs > Date.now());
  return a;
}

// The normalized latest run includes a running turn. An incomplete list row,
// ambiguous request or inconsistent run is never evidence of a quiet thread.
function activity(a: TalkInspection, observation: unknown) {
  const target = { ...expected(a), assignmentId: a.assignmentId, admissionId: a.admissionId,
    workerId: a.binding.workerId, profileId: a.profile.id, canInspect: true, source: "planning" };
  if (same(observation, target)) return "idle";
  const running = { ...target, status: "running", activeRunId: a.latestRunId };
  if (same(observation, running)) return "busy";
  const count = z.number().int().positive().safe().parse((observation as typeof target).pendingRequestCount);
  check(same(observation, { ...running, status: "waiting", pendingRequestCount: count, waitingForInput: true }));
  return "question";
}

/** One private observation. The caller must reload the same authorized ledger
 * evidence on both sides of the probe. No transcript or prompt operation exists here. */
export async function inspectTalkDestination(local: InspectionAuthority, talkId: string,
  confirm: (assignment: TalkInspection) => Promise<{ state: string; versions: readonly string[]; work: readonly string[] }>,
  probe?: InspectionProbe) {
  if (probe?.capability !== "talk-metadata-v1" || typeof probe.metadataOnly !== "function") return "unsupported";
  const metadataOnly = probe.metadataOnly;
  const a = currentInspection(local, talkId);
  const recheck = () => check(probe.capability === "talk-metadata-v1" && probe.metadataOnly === metadataOnly &&
    same(a, currentInspection(local, talkId)));
  function checkLocal() {
    recheck();
    verifyGit(a);
    recheck();
  }
  const before = await confirm(a);
  checkLocal();
  const observed = await metadataOnly.call(probe, {
    environmentId: a.binding.environmentId, projectId: a.binding.t3ProjectId, threadId: a.threadId,
  });
  recheck();
  const status = activity(a, observed);
  check(same(before, await confirm(a)));
  checkLocal();
  if (status === "question" || before.state === "waiting") return "question";
  if (status === "busy" || before.state === "queued" || before.state === "thinking") return "busy";
  check(before.state === "idle");
  return "idle";
}
