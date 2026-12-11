import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

/** A migration that drops a Studio table must not leave app code that still reads it (it broke every Knowledge subject page). */
const root = process.cwd();
const migrations = readdirSync(join(root, "prisma/migrations")).filter(name => /^\d+_/.test(name)).sort();

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

test("app code does not reference Studio tables that migrations have dropped", () => {
  const live = new Set<string>();
  for (const name of migrations) {
    const sql = readFileSync(join(root, "prisma/migrations", name, "migration.sql"), "utf8");
    for (const line of sql.split("\n")) {
      const create = /^\s*CREATE TABLE (?:IF NOT EXISTS )?studio\.(\w+)/i.exec(line);
      if (create) live.add(create[1]);
      const drop = /^\s*DROP TABLE (?:IF EXISTS )?studio\.(\w+)/i.exec(line);
      if (drop) live.delete(drop[1]);
    }
  }
  const dropped = new Set<string>();
  for (const name of migrations) {
    const sql = readFileSync(join(root, "prisma/migrations", name, "migration.sql"), "utf8");
    for (const match of sql.matchAll(/^\s*DROP TABLE (?:IF EXISTS )?studio\.(\w+)/gim)) if (!live.has(match[1])) dropped.add(match[1]);
  }
  assert.ok(dropped.has("studio_knowledge_learn_areas"), "the scan must see the retired learn tables");
  const offenders: string[] = [];
  for (const dir of ["lib", "app"]) for (const file of sourceFiles(join(root, dir))) {
    const text = readFileSync(file, "utf8");
    for (const table of dropped) if (new RegExp(`studio\\.${table}\\b`).test(text)) offenders.push(`${file.slice(root.length + 1)} -> ${table}`);
  }
  assert.deepEqual(offenders, []);
});
