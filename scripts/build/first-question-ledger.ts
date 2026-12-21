import { randomUUID } from "node:crypto";
import { closeSync, constants, lstatSync, openSync, realpathSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FirstQuestionLedger } from "../../lib/build/new-conversation-bridge";

// A separate, operator-provisioned directory on the supervisor's local disk.
// Never initialize a missing or damaged file when opening an existing ledger.
function location(directory: string) {
  const stat = lstatSync(directory);
  if (!path.isAbsolute(directory) || realpathSync(directory) !== directory ||
      !stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("Expected a private first-question directory");
  return path.join(directory, "first-question.sqlite");
}

function identity(file: string) {
  const stat = lstatSync(file, { bigint: true });
  if (!stat.isFile() || stat.nlink !== BigInt(1) || Number(stat.uid) !== process.getuid?.() ||
      Number(stat.mode) & 0o077) throw Error("Unsafe first-question ledger");
  return String(stat.dev) + "/" + String(stat.ino);
}

function transaction<T>(file: string, expected: string, operation: (db: DatabaseSync) => T) {
  if (identity(file) !== expected) throw Error("First-question ledger changed");
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA busy_timeout=1000; BEGIN IMMEDIATE");
    const result = operation(db);
    if (identity(file) !== expected) throw Error("First-question ledger changed");
    db.exec("COMMIT");
    return result;
  } finally {
    db.close(); // Rolls back every uncommitted key on any collision.
  }
}

export function provisionFirstQuestionLedger(directory: string) {
  const file = location(directory);
  const fd = openSync(file, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  closeSync(fd);
  const generation = randomUUID();
  return transaction(file, identity(file), db => {
    db.exec(`CREATE TABLE ledger (id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL) STRICT;
      CREATE TABLE spent (digest TEXT PRIMARY KEY CHECK(length(digest)=64)) STRICT, WITHOUT ROWID;`);
    db.prepare("INSERT INTO ledger VALUES (1, ?)").run(generation);
    return generation;
  });
}

// The generation is pinned independently in the enrollment. Store only four
// domain-separated digests. Never expire them or infer failure from silence.
export function firstQuestionLedger(directory: string): FirstQuestionLedger {
  const file = location(directory);
  const original = identity(file);
  return {
    claim(generation, keys) {
      try {
        if (location(directory) !== file || keys.length !== 4 || !keys.every(key => /^[a-f0-9]{64}$/.test(key))) return false;
        return transaction(file, original, db => {
          if (db.prepare("SELECT generation FROM ledger WHERE id=1").get()?.generation !== generation) return false;
          const insert = db.prepare("INSERT INTO spent(digest) VALUES (?)");
          for (const key of keys) {
            if (insert.run(key).changes !== 1) throw Error("Missing claim");
          }
          return true;
        });
      } catch {
        return false;
      }
    },
  };
}
