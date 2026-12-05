import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const t3ConversationSchema = `
  CREATE TABLE projection_projects(project_id TEXT PRIMARY KEY,title TEXT NOT NULL,workspace_root TEXT NOT NULL,scripts_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT,default_model_selection_json TEXT,default_thread_env_mode TEXT,favicon_path TEXT,auto_pull INTEGER NOT NULL DEFAULT 0,project_icon_json TEXT);
  CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,default_provider TEXT NOT NULL,
    runtime_mode TEXT NOT NULL,interaction_mode TEXT NOT NULL,active_provider_thread_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,archived_at TEXT,deleted_at TEXT,payload_json TEXT NOT NULL,provider_instance_id TEXT);
  CREATE TABLE orchestration_v2_projection_messages(message_id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,run_id TEXT,node_id TEXT,role TEXT NOT NULL,
    streaming INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_runs(run_id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,ordinal INTEGER NOT NULL,provider TEXT NOT NULL,provider_thread_id TEXT,
    status TEXT NOT NULL,requested_at TEXT NOT NULL,completed_at TEXT,payload_json TEXT NOT NULL,provider_instance_id TEXT);`;

const literal = (text: string) => "'" + text.replaceAll("'", "''") + "'";
const time = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString();

export async function makeThreadFixture() {
  const home = await realpath(await mkdtemp(join(tmpdir(), "knowledge-thread-fixture-")));
  const repo = join(home, "Orchard");
  const sqlite = join(home, ".t3/userdata/statev2.sqlite");
  const sql = (input: string) => execFileSync("/usr/bin/sqlite3", [sqlite], { input, stdio: ["pipe", "ignore", "pipe"] });
  await mkdir(repo);
  await mkdir(dirname(sqlite), { recursive: true });
  execFileSync("/usr/bin/git", ["-C", repo, "init", "-q"]);
  sql(t3ConversationSchema + `
    INSERT INTO projection_projects(project_id,title,workspace_root,created_at,updated_at)
    VALUES('orchard','Orchard',${literal(repo)},'${time(0)}','${time(59)}');`);
  function thread(id: string, title: string, parent?: string) {
    const payload = JSON.stringify(parent ? { lineage: { parentThreadId: parent, relationshipToParent: "subagent" } } : {});
    sql(`INSERT INTO orchestration_v2_projection_threads VALUES
      (${literal(id)},'orchard',${literal(title)},'codex','full-access','default',NULL,'${time(0)}','${time(59)}',NULL,NULL,${literal(payload)},NULL);`);
  }
  function exchange(threadId: string, minute: number, user: string, answer: string, parent?: string) {
    const id = literal(threadId);
    const run = literal(`${threadId}-run-${minute}`);
    const created = literal(time(minute));
    const completed = literal(time(minute + 1));
    sql(`INSERT INTO orchestration_v2_projection_runs VALUES(${run},${id},${minute},'codex',NULL,'completed',${created},${completed},'{}',NULL);
      INSERT INTO orchestration_v2_projection_messages VALUES
      (${run}||'-u',${id},NULL,NULL,'user',0,${created},${created},
        ${literal(JSON.stringify({ text: user, createdBy: parent ? "agent" : "user", ...(parent ? { senderThreadId: parent } : {}) }))}),
      (${run}||'-a',${id},${run},NULL,'assistant',0,${completed},${completed},
        ${literal(JSON.stringify({ text: answer, createdBy: "agent" }))});`);
  }
  return { home, repo, thread, exchange, close: () => rm(home, { recursive: true, force: true }) };
}
