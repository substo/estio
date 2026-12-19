import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { Profile } from "./contract";
import { talkDestination, type TalkAuthority, type TalkTransport } from "./talk-destination";

const profile: Profile = {
  id: "approved", provider: "codex", model: "fixture", account: "default", billing: "subscription",
  options: { reasoningEffort: "high" }, enabled: true, quotaBucket: "local", taskTypes: ["review"],
  tools: ["git-read"], dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [],
};
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
  cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  env: { NODE_ENV: "test", PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file" },
}).trim();
const commit = (root: string) => git(root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
  "commit", "--allow-empty", "-m", "synthetic");
const origin = "git@github.com:substo/estio.git";
const question = "  Improve Add source.\r\n🍎";
const messages = [{ role: "assistant", text: "Draft", runId: "run-1" }];
function identity(dir: string) {
  const { dev, ino } = statSync(dir, { bigint: true });
  return `${dev}:${ino}`;
}

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "talk-destination-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = path.join(root, "checkout"), worktreePath = path.join(root, "conversation");
  git(root, "init", "-b", "main", checkout);
  commit(checkout);
  git(checkout, "remote", "add", "origin", origin);
  git(checkout, "worktree", "add", "-b", "build/discuss", worktreePath);
  const base = git(checkout, "rev-parse", "HEAD");
  const binding = {
    workerId: "mac", environmentId: "local", t3ProjectId: "project", projectId: "estio-pilot",
    repositoryId: "estio-repository", repository: "github.com/substo/estio", checkout,
    checkoutId: identity(checkout), commonDir: path.join(checkout, ".git"),
    commonId: identity(path.join(checkout, ".git")), checkoutHead: base,
  };
  function flow(operation: "history" | "send" | "first") {
    const first = operation === "first";
    const assignment = {
      operation, binding: structuredClone(binding), talkId: "discussion", threadId: "assigned", branch: "build/discuss",
      worktreePath, worktreeId: identity(worktreePath), base, profile: structuredClone(profile), latestRunId: first ? null : "run-1",
    };
    const input = operation === "history"
      ? { operation, talkId: "discussion", threadId: "assigned", limit: 60 }
      : { operation, talkId: "discussion", threadId: first ? null : "assigned", base, profile: structuredClone(profile) };
    const current = structuredClone(binding);
    const local: TalkAuthority = { binding: () => current, assignment: talk => talk === "discussion" ? assignment : null };
    // These are independently supplied observations, never copied from the requested target.
    const observed = {
      environmentId: "local", projectId: "project", threadId: "assigned", branch: "build/discuss", worktreePath, checkout,
      providerInstanceId: "codex", model: "fixture", account: "default", billing: "subscription",
      options: { reasoningEffort: "high" }, tools: ["git-read"], latestRunId: first ? null : "run-1",
      activeRunId: null, pendingRequestCount: 0, waitingForInput: false, archived: false, settled: false, snoozed: false,
      ...(first ? { status: "idle", itemCount: 0 } : { status: "completed" }),
    };
    const calls: unknown[] = [], probes: unknown[] = [], prepared: string[] = [];
    const transport: TalkTransport = {
      async metadataOnly(selector) { probes.push(selector); return structuredClone(observed); },
      async read(target, limit) { calls.push({ target, limit }); return { source: structuredClone(observed), messages }; },
      async send(target, prompt) { calls.push({ target, prompt }); },
    };
    const run = () => talkDestination(local, input, transport, operation === "history" ? undefined : () => {
      prepared.push(question);
      return question;
    });
    async function deny() {
      assert.deepEqual(await run(), { status: "denied" }, operation);
      assert.deepEqual(prepared, [], operation);
      assert.deepEqual(calls, [], operation);
    }
    return { assignment, input, current, local, transport, observed, probes, calls, prepared, run, deny };
  }
  return { flow, checkout, worktreePath, root };
}

test("only the exact destination receives the unchanged prompt or bounded history request", async t => {
  const { flow } = fixture(t);
  for (const operation of ["first", "send", "history"] as const) {
    const f = flow(operation);
    assert.deepEqual(await f.run(), operation === "history" ? { status: "history", messages } : { status: "submitted" });
    assert.deepEqual(f.calls, [operation === "history" ? { target: f.observed, limit: 60 } : { target: f.observed, prompt: question }]);
    assert.deepEqual(f.prepared, operation === "history" ? [] : [question]);
    assert.equal(f.probes.length, 2);
    for (const probe of f.probes) assert.deepEqual(probe, { environmentId: "local", projectId: "project", threadId: "assigned" });
    f.calls.length = 0;
    f.prepared.length = 0;
    f.observed.environmentId = "other";
    await f.deny();
  }
});

test("no supported metadata path means no reads or sends, even with a valid assignment", async t => {
  const { flow } = fixture(t);
  for (const operation of ["history", "send", "first"] as const) {
    const f = flow(operation);
    assert.deepEqual(await talkDestination(f.local, f.input), { status: "unsupported" });
    Reflect.deleteProperty(f.transport, "metadataOnly");
    assert.deepEqual(await f.run(), { status: "unsupported" });
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.prepared, []);
    f.transport.metadataOnly = async () => { throw new Error("private diagnostic"); };
    await f.deny();
    f.transport.metadataOnly = async () => ({ thread: f.observed, messages: [] });
    await f.deny();
  }
});

test("a change during prompt preparation stops the send before releasing any text", async t => {
  const { flow } = fixture(t);
  for (const operation of ["first", "send"] as const) {
    const f = flow(operation);
    const result = await talkDestination(f.local, f.input, f.transport, () => {
      f.observed.threadId = "reassigned";
      return question;
    });
    assert.deepEqual(result, { status: "denied" });
    assert.deepEqual(f.calls, []);
  }
});

test("swapped selectors, missing fields, profile drift and conflicting runs stop before content", async t => {
  const { flow } = fixture(t);
  for (const operation of ["history", "send", "first"] as const) {
    for (const change of [
      { environmentId: "remote" }, { projectId: "other" }, { threadId: "unassigned" }, { checkout: "/" },
      { worktreePath: "/other" }, { branch: "build/other" }, { providerInstanceId: "other" }, { model: "latest" },
      { account: "other" }, { billing: "api" }, { options: {} }, { tools: ["git-read", "code-write"] },
      { status: "running" }, { activeRunId: "active" }, { pendingRequestCount: 1 }, { latestRunId: "previous" },
      { waitingForInput: true }, { archived: true }, { settled: true }, { snoozed: true }, { messages: [] },
    ]) {
      const f = flow(operation);
      Object.assign(f.observed, change);
      await f.deny();
    }
    for (const key of Object.keys(flow(operation).observed)) {
      const f = flow(operation);
      Reflect.deleteProperty(f.observed, key);
      await f.deny();
    }
  }
});

test("poll, report and assignment cannot substitute for independent worker and project authority", async t => {
  const { flow } = fixture(t);
  for (const operation of ["history", "send", "first"] as const) {
    for (const key of Object.keys(flow(operation).current)) {
      const f = flow(operation);
      Object.assign(f.current, { [key]: "other" });
      await f.deny();
    }
    for (const change of [{ talkId: "other" }, { operation: "unknown" }, { threadId: "other" }, { external: null },
      { profile: null }, { latestRunId: undefined }, { branch: "../escape" }, { base: "HEAD" }]) {
      const f = flow(operation);
      Object.assign(f.assignment, change);
      await f.deny();
    }
    const f = flow(operation);
    f.local.assignment = () => f.input;
    await f.deny();
    f.local.assignment = () => [f.assignment, f.assignment];
    await f.deny();
    f.local.assignment = () => null;
    await f.deny();
    f.local.assignment = () => f.assignment;
    Object.assign(f.input, { threadId: "reported" });
    Object.assign(f.observed, { threadId: "reported" });
    await f.deny();
  }
});

test("send requires the exact authorized profile, read permission and a planning conversation", async t => {
  const { flow } = fixture(t);
  for (const operation of ["send", "first"] as const) {
    for (const change of [{ quotaBucket: "other" }, { maxAttempts: 2 }, { tools: ["code-write"] },
      { account: "other" }, { options: { reasoningEffort: "low" } }, { billing: "api" }, { enabled: false }]) {
      const f = flow(operation);
      Object.assign(f.input, { profile: { ...profile, ...change } });
      await f.deny();
    }
    for (const change of [{ enabled: false }, { taskTypes: ["implementation"] }, { tools: ["test"] },
      { account: "other" }, { options: { constructor: true } }]) {
      const f = flow(operation);
      Object.assign(f.assignment.profile, change);
      Object.assign(f.input, { profile: f.assignment.profile });
      Object.assign(f.observed, { account: f.assignment.profile.account, tools: f.assignment.profile.tools, options: f.assignment.profile.options });
      await f.deny();
    }
    const f = flow(operation);
    f.local.assignment = () => f.assignment;
    f.input.talkId = f.assignment.talkId = "execution-job";
    await f.deny();
  }
});

test("a first turn needs a verified empty reservation and pinned base, with no fallback from send", async t => {
  const { flow } = fixture(t);
  const f = flow("first");
  Object.assign(f.observed, { itemCount: 1 });
  await f.deny();
  Object.assign(f.observed, { itemCount: 0 });
  Object.assign(f.input, { base: "a".repeat(40) });
  await f.deny();
  const prior = flow("send");
  prior.input.threadId = null;
  await prior.deny();
  prior.input.operation = "first";
  await prior.deny();
});

test("recheck the binding and assignment after awaiting metadata and discard late history", async t => {
  const { flow } = fixture(t);
  for (const operation of ["history", "send", "first"] as const) {
    const f = flow(operation);
    f.transport.metadataOnly = async () => { f.current.environmentId = "moved"; return f.observed; };
    await f.deny();
    f.current.environmentId = "local";
    f.transport.metadataOnly = async () => { f.assignment.profile.quality = 1; return f.observed; };
    await f.deny();
  }
  const f = flow("history");
  f.transport.read = async () => ({ source: { ...f.observed, threadId: "other" }, messages });
  assert.deepEqual(await f.run(), { status: "denied" });
  f.transport.read = async () => { f.current.workerId = "new"; return { source: f.observed, messages }; };
  assert.deepEqual(await f.run(), { status: "denied" });
});

test("read actual Git origins and linked worktree state, even when both metadata sources agree", async t => {
  const { flow, root, checkout, worktreePath } = fixture(t);
  async function denied() {
    for (const op of ["history", "send", "first"] as const) await flow(op).deny();
  }
  git(checkout, "remote", "set-url", "origin", "https://example.invalid/substo/estio");
  await denied();
  git(checkout, "remote", "set-url", "origin", origin);
  git(checkout, "config", "url.https://example.invalid/.insteadOf", "git@github.com:");
  await denied();
  git(checkout, "config", "--unset", "url.https://example.invalid/.insteadOf");
  const alias = path.join(root, "alias");
  symlinkSync(worktreePath, alias);
  const other = path.join(root, "other");
  git(root, "clone", "--local", checkout, other);
  git(other, "remote", "set-url", "origin", origin);
  git(other, "switch", "-c", "build/discuss");
  for (const wrong of [alias, checkout, other]) {
    const f = flow("history");
    f.assignment.worktreePath = f.observed.worktreePath = wrong;
    f.assignment.worktreeId = identity(wrong);
    await f.deny();
  }
  git(worktreePath, "branch", "-m", "build/moved");
  await denied();
  git(worktreePath, "branch", "-m", "build/discuss");
  commit(worktreePath);
  await denied();
});

test("a replacement worktree with identical Git links and revision loses the enrolled identity", async t => {
  const { flow, root, worktreePath } = fixture(t);
  const send = flow("send"), history = flow("history");
  const old = path.join(root, "retained");
  renameSync(worktreePath, old);
  cpSync(old, worktreePath, { recursive: true });
  assert.equal(git(worktreePath, "rev-parse", "HEAD"), send.assignment.base);
  await send.deny();
  await history.deny();
});

test("a lost response after send remains uncertain and never triggers a retry", async t => {
  const f = fixture(t).flow("send");
  f.transport.send = async (_, prompt) => { f.calls.push(prompt); throw new Error("private detail"); };
  assert.deepEqual(await f.run(), { status: "uncertain" });
  assert.deepEqual(f.calls, [question]);
});
