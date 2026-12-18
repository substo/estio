import { readFile, stat, writeFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { hour, snapshot, type Snapshot } from "./policy";

export const root = "/var/lib/estio-postgres-backup";
export async function readJson(name: string, dir = root): Promise<unknown> {
  const file = dir + "/" + name;
  if ((await stat(file)).size > 65536) throw Error("Oversized state");
  return JSON.parse(await readFile(file, "utf8"));
}
export async function save(name: string, data: unknown, dir = root) {
  const tmp = dir + "/." + randomUUID();
  await writeFile(tmp, JSON.stringify(data), {flag:"wx",mode:0o600});
  await rename(tmp, dir + "/" + name);
}
export async function timestamp(name: string, dir = root) {
  try { return (await stat(dir + "/" + name)).mtime.toISOString(); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
}
export async function status(dir = root) {
  const data = await readJson("health.json", dir).then(v => snapshot.parse(v)).catch(() => null);
  const pending = await timestamp("request",dir).catch(() => null);
  const running = await timestamp("running",dir).catch(() => null);
  const attempted = await timestamp("requested-at",dir).catch(() => null);
  return {data, pending, running, attempted};
}
export function allowed(s: Snapshot | null, now: number) {
  return !!s && s.schedule && s.free >= 8*1024**3 && Date.parse(s.at) <= now && now-Date.parse(s.at) <= hour/3 &&
    (!s.latest || now-Date.parse(s.latest.verifiedAt) >= hour);
}
export async function requestBackup(dir = root) {
  const {data,pending,running,attempted} = await status(dir);
  if ((attempted && Date.now()-Date.parse(attempted)<hour) || pending || running || !allowed(data, Date.now())) return false;
  try { await writeFile(dir+"/request","backup\n",{flag:"wx",mode:0o600}); return true; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
}
