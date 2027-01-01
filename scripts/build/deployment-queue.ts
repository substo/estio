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

// Publication can precede acceptance. Check the full local ledger, including
// jobs outside the bounded Work report, before organizing the original thread.
export function queueClear(thread:string, root=join(homedir(),".config/estio/ship-queue")){
  const file=join(root,"queue.sqlite3");
  try {
    const stat=lstatSync(file);
    if(!stat.isFile() || stat.uid!==process.getuid?.() || stat.mode & 0o077) return false;
    const db=new DatabaseSync(file,{readOnly:true});
    try {
      return !db.prepare(`SELECT 1 FROM jobs JOIN replies ON job=id WHERE requester=?
        AND state IN ('queued','claimed','deploying','verifying','held') LIMIT 1`).get(thread);
    } finally { db.close(); }
  } catch(error) {
    return (error as NodeJS.ErrnoException).code==="ENOENT";
  }
}
