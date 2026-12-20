import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { approvalPath, privateDirectory, readApproval, workerStorage, writePrivateJson } from "./worker-storage";
import type { MergeApproval } from "./thread-merge";
import { runT3Attempt, showThread } from "./t3";
import type { Profile } from "./contract";

export type ThreadAction = { id: string; kind: "merge" | "deploy"; state: "queued" | "running" | "done" | "blocked"; at: string; revision?: string; reason?: string; text?: string; sha?: string; stopped?: boolean; reconcile?: boolean; resume?: boolean; dispatched?: boolean; comment?: string };
const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";
export function actionPrompt(action: ThreadAction, input: { title: string; files: string[]; base: string; canonical: string; branch: string; target: string; checkpointBase: string; receipt?: string }) {
  const command = (phase: string) => `BUILD_CHECKPOINT_DIR=${quote(input.checkpointBase)} node --import tsx scripts/build-thread-merge.ts ${phase} ${quote(input.receipt!)}`;
  return `[Build action ${action.id}]\nThe owner approved ${action.kind} for ${JSON.stringify(input.title)}. Continue in THIS conversation using its research and decisions. This explicit approval supersedes earlier planning-only / never-commit instructions solely for this action.\n` + (action.kind === "merge"
    ? `Accept and merge the reviewed changes from branch ${JSON.stringify(input.branch)} into ${input.target}. Reviewed source files: ${JSON.stringify(input.files)}; reviewed base ${input.base}. Use the guarded helper in canonical checkout ${JSON.stringify(input.canonical)}: ${command("prepare")}. It commits only reviewed content and prepares the canonical merge without pushing. Inspect the merge, resolve conflicts yourself using this conversation, preserving both changes. If resolution needs unrelated files, stop and ask. Run proportionate checks and commit the canonical merge. Then run ${command("finish")} from that checkout; it verifies the exact parents and file scope before pushing. Never push manually, force-push, reset, deploy, or bypass the helper. Finish with the actual remote revision and result.\n`
    : `Deploy EXACT approved canonical revision ${action.revision}. Use only the clean canonical checkout ${JSON.stringify(input.canonical)}, branch ${input.target}, equal to its freshly fetched remote tip. Stop if it differs from ${action.revision}; this approval does not cover another revision. Read AGENTS.md, documentation/release-workflow.md and .agents/skills/deploy-estio/SKILL.md. Run PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh in that checkout, in the foreground. Never deploy from this task worktree. Preserve all lease, ancestry, fingerprint, backup and manifest guards. No manual cutover, lock deletion or retry after failure. Verify public health/version and the serving manifest. Report actual revision/build/slot and any failure.\n`) + `Owner follow-up: ${JSON.stringify(action.comment ?? "none")}. ${action.resume ? "This is an explicitly approved retry. Preserve existing commits/conflict resolution. For a merge, inspect the existing receipt and canonical merge state before preparing anything again; resolve/commit an already prepared merge and run finish with that same receipt." : ""} Do not start another thread. If anything is ambiguous or blocked, explain it here rather than claiming completion.`;
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();
/** Read-only verification; all Git mutations and deployment commands belong to the thread. */
export async function verifyThreadAction(action: ThreadAction, input: { checkout: string; canonical: string; target: string; branch: string; base: string; files: string[] }) {
  const remote = git(input.checkout, "ls-remote", "--exit-code", "origin", `refs/heads/${input.target}`).split(/\s/)[0];
  if (!/^[a-f0-9]{40}$/.test(remote)) throw new Error("Remote release identity unavailable");
  if (action.kind === "deploy") {
    const buildId = (await readFile(`${input.canonical}/.next/BUILD_ID`, "utf8")).trim();
    const version = await fetch("https://estio.co/api/version", { cache: "no-store", signal: AbortSignal.timeout(15000) }).then(r => { if (!r.ok) throw Error("Version check failed"); return r.json(); });
    const serving = JSON.parse(execFileSync("ssh", ["root@138.199.214.117", "python3 /usr/local/lib/estio/deploy-guard.py inspect"], { encoding: "utf8", timeout: 30000 }));
    if (serving.revision !== action.revision || remote !== action.revision || version.buildId !== serving.buildId || buildId !== serving.buildId) throw new Error("Serving release does not match the approved revision/build");
    const health = await fetch("https://estio.co/api/health", { signal: AbortSignal.timeout(15000) });
    if (!health.ok) throw new Error("Public health check failed");
    return serving.revision as string;
  }
  const task = git(input.checkout, "rev-parse", `refs/heads/${input.branch}`);
  git(input.checkout, "merge-base", "--is-ancestor", task, remote);
  git(input.checkout, "merge-base", "--is-ancestor", input.base, task);
  git(input.checkout, "diff", "--check", input.base, task);
  const files = git(input.checkout, "diff", "--name-only", input.base, task).split("\n").filter(Boolean);
  if (files.some(f => !input.files.includes(f)) || !files.length) throw new Error("Task commit differs from the reviewed file scope");
  return remote;
}
export async function runThreadAction(input: { action: ThreadAction; command: string; checkout: string; canonical: string; target: string; worktree: string; threadId: string; branch: string; title: string; base: string; files: string[]; profile: Profile; approvalRoot: string; dispatched: () => Promise<void> }) {
  const storage = workerStorage(process.env);
  if (input.approvalRoot !== storage.approvalRoot) throw new Error("Unverified approval directory");
  const receipt = input.action.kind === "merge" ? approvalPath(storage, input.action.id) : undefined;
  const prior = () => {
    const saved = readApproval(receipt!);
    if (saved.checkout !== input.checkout || saved.worktree !== input.worktree || saved.canonical !== input.canonical ||
        saved.target !== input.target || saved.branch !== input.branch || saved.base !== input.base ||
        JSON.stringify(saved.files) !== JSON.stringify(input.files)) throw new Error("Prior merge approval does not match this task");
    return saved;
  };
  const before = await showThread(input.command, input.checkout, input.threadId);
  if (before.thread?.branch !== input.branch || before.thread.worktreePath !== input.worktree) throw new Error("Conversation workspace changed; review its linkage first");
  if (before.thread?.activeRunId || before.thread?.pendingRequestCount) throw new Error("Conversation is busy or waiting for an answer; open it before retrying this action");
  if (input.action.reconcile) {
    if (input.action.kind === "merge") {
      const saved = prior();
      const task = saved.taskSha ?? `refs/heads/${input.branch}`;
      for (const { file, blob } of saved.blobs) {
        let actual: string | null = null;
        try { actual = git(input.checkout, "rev-parse", `${task}:${file}`); } catch { /* deletion */ }
        if (actual !== blob) throw new Error(`Committed content differs from the review: ${file}`);
      }
    }
    return { sha: await verifyThreadAction(input.action, input), text: "Existing conversation outcome checked; no new command sent" };
  }
  if (input.action.kind === "deploy") {
    const remote = git(input.checkout, "ls-remote", "origin", `refs/heads/${input.target}`).split(/\s/)[0];
    if (remote !== input.action.revision) throw new Error("Release changed since approval; approve the new release explicitly");
  }
  let expected: MergeApproval["blobs"] = [];
  if (receipt) {
    if (input.action.resume) {
      expected = prior().blobs;
    } else {
      privateDirectory(storage.checkpointDir);
      privateDirectory(input.approvalRoot);
      expected = input.files.map(file => ({ file, blob: existsSync(path.join(input.worktree, file)) ? git(input.worktree, "hash-object", "--", file) : null }));
      const approval: MergeApproval = { scope: storage.scope, actionId: input.action.id, checkout: input.checkout, worktree: input.worktree,
        canonical: input.canonical, target: input.target, title: input.title, branch: input.branch, files: input.files, base: input.base, blobs: expected };
      writePrivateJson(receipt, approval, "create");
    }
  }
  await input.dispatched(); // Durable claim BEFORE send; never automatically resend after an uncertain failure.
  const result = await runT3Attempt({ command: input.command, checkout: input.checkout, profile: input.profile, base: input.base, branch: input.branch, title: input.title,
    prompt: actionPrompt(input.action, { ...input, checkpointBase: storage.checkpointBase, receipt }), continueThreadId: input.threadId, signal: new AbortController().signal, onThread: async () => {} });
  if (!result.stopped || result.needsAnswer || result.status !== "completed") throw new Error(result.needsAnswer ? "The conversation needs your answer; open it" : `Conversation stopped with ${result.status}; inspect it before another attempt`);
  for (const { file, blob } of expected) {
    let actual: string | null = null;
    try { actual = git(input.checkout, "rev-parse", `refs/heads/${input.branch}:${file}`); } catch { /* approved deletion */ }
    if (blob !== actual) throw new Error(`The committed task differs from the reviewed content: ${file}`);
  }
  return { sha: await verifyThreadAction(input.action, input), text: result.text.slice(0, 6000) };
}
