import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { deploymentHeader, deploymentSnapshot } from "../../lib/build/deployment-queue";

// Only the projection is eligible for transport. Do not copy request details or claims.
export function deploymentHeaders(root = join(homedir(), ".config/estio/ship-queue")): Record<string,string> {
  try {
    const file = join(root, "queue.sqlite3");
    for (const path of [root, file]) {
      const stat = lstatSync(path);
      if (stat.uid !== process.getuid?.() || stat.mode & 0o077 ||
        !(path === root ? stat.isDirectory() : stat.isFile())) return {};
    }
    const db = new DatabaseSync(file, {readOnly:true});
    try {
      const raw = db.prepare("SELECT snapshot FROM inbox WHERE id=1").get()?.snapshot;
      if (typeof raw !== "string" || raw.length > 2400) return {};
      const data = deploymentSnapshot.parse({...JSON.parse(raw), observed:Date.now()});
      return {[deploymentHeader]:Buffer.from(JSON.stringify(data)).toString("base64url")};
    } finally { db.close(); }
  } catch {
    // Missing, busy or malformed local queue. A previous report must age out.
    return {};
  }
}
