import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, type Stats } from "node:fs";
import path from "node:path";
import { inventoryRepository } from "./inventory-evidence";
import type { BuildProjectContext } from "./project-access";

// Keep the local pilot in step with the server binding without importing database authority.
const pilot = { projectId: "estio-pilot" satisfies BuildProjectContext["projectId"], repository: inventoryRepository };
type Binding = { projectId: string; repository: { id: string; identity: string } };
type Settings = Partial<NodeJS.ProcessEnv>;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const recovery = "Preserve worker files and reconcile ownership before retrying. See worker-storage.md.";

function absolute(dir: string | undefined) {
  if (!dir || !path.isAbsolute(dir) || dir.split(path.sep).includes("..") || /[\x00-\x1f]/.test(dir))
    throw new Error("Worker storage requires absolute local directories without traversal");
  return path.resolve(dir);
}

/** Only trusted local configuration selects roots. No filesystem access during diagnostics. */
export function workerStorage(env: Settings, binding: Binding = pilot) {
  const { projectId, repository: { id, identity } } = binding;
  if (![projectId, id, identity].every(part => typeof part === "string" && part.trim())) throw new Error("Missing storage identity");
  const scope = "dearbuild-v1-" + hash(JSON.stringify([projectId, id, identity]));
  const homeBase = path.join(absolute(env.HOME), ".estio-build");
  const checkpointBase = absolute(env.BUILD_CHECKPOINT_DIR ?? homeBase);
  const deliveryBase = absolute(env.BUILD_DELIVERY_ROOT ?? path.join(checkpointBase, "delivery"));
  const checkpointDir = path.join(checkpointBase, scope);
  return { scope, homeBase, checkpointBase, deliveryBase, checkpointDir,
    deliveryRoot: path.join(deliveryBase, scope), approvalRoot: path.join(checkpointDir, "actions") };
}
type Storage = ReturnType<typeof workerStorage>;

const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
const owned = (info: Stats) => !process.getuid || info.uid === process.getuid();

// Walk from the filesystem root. Recursive mkdir followed by realpath can already have
// created directories through an intermediate link. Never chmod existing legacy paths.
function directory(dir: string, create: boolean) {
  let current = path.parse(absolute(dir)).root;
  for (const part of dir.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let info = stat(current);
    if (!info) {
      if (!create) return undefined;
      mkdirSync(current, { mode: 0o700 });
      info = lstatSync(current);
    }
    if (!info.isDirectory() || (!owned(info) && info.uid !== 0) || ((info.mode & 0o022) && !(info.mode & 0o1000)))
      throw new Error("Unsafe worker directory. " + recovery);
  }
  return lstatSync(dir);
}

export function privateDirectory(dir: string, create = true) {
  const info = directory(dir, create);
  if (!info || !owned(info) || (info.mode & 0o077)) throw new Error("Missing or unsafe private worker directory. " + recovery);
}

function rejectLegacy(file: string) {
  if (directory(path.dirname(file), false) && stat(file)) throw new Error("Matching unscoped worker artifact. " + recovery);
}

function checkFile(info: Stats) {
  if (!info.isFile() || !owned(info) || info.nlink !== 1 || (info.mode & 0o077))
    throw new Error("Unsafe private worker file. " + recovery);
}

export function readPrivateJson(file: string) {
  privateDirectory(path.dirname(file), false);
  const info = stat(file);
  if (!info) throw new Error("Missing private worker receipt. " + recovery);
  checkFile(info);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    checkFile(opened);
    if (opened.dev !== info.dev || opened.ino !== info.ino) throw new Error("Worker receipt changed. " + recovery);
    try { return JSON.parse(readFileSync(fd, "utf8")); }
    catch { throw new Error("Unreadable private worker receipt. " + recovery); }
  } finally { closeSync(fd); }
}

export function writePrivateJson(file: string, value: unknown, mode: "create" | "replace") {
  privateDirectory(path.dirname(file), false);
  const info = stat(file);
  if (info) {
    checkFile(info);
    if (mode === "create") throw new Error("Worker receipt already exists. " + recovery);
  }
  // Replace atomically. Never truncate a linked target or expose a partial checkpoint.
  const target = mode === "create" ? file : file + "." + randomUUID() + ".tmp";
  const data = JSON.stringify(value, (key, val) => key === "attemptId" ? undefined : val, 2);
  writeFileSync(target, data, { mode: 0o600, flag: "wx" });
  if (target !== file) renameSync(target, file);
}

export function jobStorage(storage: Storage, jobId: string, requireDelivery = false) {
  if (typeof jobId !== "string" || !jobId) throw new Error("Missing worker job identity");
  const deliveryId = hash(jobId), name = deliveryId + ".json";
  for (const base of new Set([storage.checkpointBase, storage.homeBase])) {
    rejectLegacy(path.join(base, name));
    rejectLegacy(path.join(base, name + ".result.json"));
  }
  for (const base of new Set([storage.deliveryBase, path.join(storage.checkpointBase, "delivery"), path.join(storage.homeBase, "delivery")])) {
    rejectLegacy(path.join(base, "receipts", name));
    rejectLegacy(path.join(base, "worktrees", deliveryId));
  }
  const checkpoint = path.join(storage.checkpointDir, name);
  const result = checkpoint + ".result.json";
  if (directory(storage.checkpointDir, false)) {
    privateDirectory(storage.checkpointDir, false);
    for (const file of [checkpoint, result]) {
      const info = stat(file);
      if (info) checkFile(info);
    }
  }
  // A new T3 turn can start before its worktree is reported. Check existing
  // directories now, and never replace the missing receipt of a known delivery.
  const receipts = path.join(storage.deliveryRoot, "receipts");
  for (const dir of [storage.deliveryRoot, receipts, path.join(storage.deliveryRoot, "worktrees")]) {
    if (directory(dir, false)) privateDirectory(dir, false);
  }
  const receipt = stat(path.join(receipts, name));
  if (receipt) checkFile(receipt);
  else if (requireDelivery) throw new Error("Missing preserved delivery receipt. " + recovery);
  return { checkpoint, result, deliveryRoot: storage.deliveryRoot };
}

export function approvalPath(storage: Storage, actionId: string) {
  if (typeof actionId !== "string" || !/^[a-zA-Z0-9-]{1,120}$/.test(actionId)) throw new Error("Invalid action identity");
  const name = actionId + ".json";
  // Older relays ignored BUILD_CHECKPOINT_DIR for actions.
  for (const base of new Set([storage.homeBase, storage.checkpointBase])) rejectLegacy(path.join(base, "actions", name));
  return path.join(storage.approvalRoot, name);
}

/** The relay and both CLI phases require exactly the same private path and binding. */
export function readApproval(file: string, storage = workerStorage(process.env)) {
  const actionId = path.basename(file, ".json");
  if (file !== approvalPath(storage, actionId)) throw new Error("Unverified approval path. " + recovery);
  privateDirectory(storage.checkpointDir, false);
  const saved = readPrivateJson(file) as import("./thread-merge").MergeApproval;
  if (saved.scope !== storage.scope || saved.actionId !== actionId || !Array.isArray(saved.files) ||
      !Array.isArray(saved.blobs) || !saved.files.length || saved.blobs.length !== saved.files.length ||
      saved.blobs.some(({ file, blob }, i) => file !== saved.files[i] || (blob !== null && !/^[0-9a-f]{40}$/.test(blob))))
    throw new Error("Unverified approval receipt. " + recovery);
  return saved;
}
