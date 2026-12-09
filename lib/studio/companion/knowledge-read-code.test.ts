import assert from "node:assert/strict";
import test from "node:test";
import { codeQuoteMatches, projectArea, readCode, readProjectMap } from "./knowledge-read-code";

const root = process.cwd();
test("read_code finds a component by name and reads a span, and refuses secrets and escapes", async () => {
  const found = await readCode({ query: "subject-outline" }, [root]) as { results: Array<{ path: string }> };
  assert.ok(found.results.some(item => item.path.endsWith("subject-outline.tsx")));
  const span = await readCode({ path: "lib/studio/knowledge-agent/tools.ts", from: 1, to: 3 }, [root]) as { text: string };
  assert.match(span.text, /^1: import/);
  assert.equal((await readCode({ path: ".env.prod" }, [root])).error, "not_found");
  assert.equal((await readCode({ path: "../../etc/passwd" }, [root])).error, "not_found");
  assert.equal((await readCode({ query: "x" }, [])).error, "no_repository");
});

test("project map groups tracked files into areas with fingerprints and marks changed areas against the saved cursor", async () => {
  const name = require("node:path").basename(root);
  const first = await readProjectMap([root], name, {}) as { areas: Array<{ area: string; files: number; fingerprint: string; changed: boolean }>; changedAreas: number; commit: string | null };
  assert.ok(first.areas.length > 3 && first.areas.every(item => item.changed && /^[a-f0-9]{16}$/.test(item.fingerprint)));
  assert.ok(first.areas.some(item => item.area.startsWith("lib/")) && !first.areas.some(item => /\.env|secret/i.test(item.area)));
  const saved = Object.fromEntries(first.areas.slice(0, 2).map(item => [item.area, { fingerprint: item.fingerprint }]));
  const second = await readProjectMap([root], name, saved) as typeof first;
  assert.equal(second.changedAreas, first.changedAreas - 2);
  assert.equal((await readProjectMap([root], "other-folder", {})).error, "no_repository");
  assert.equal(projectArea("README.md"), "(root files)");
  assert.equal(projectArea("app/(main)/studio/page.tsx"), "app/(main)/studio");
  assert.equal(projectArea("lib/studio/a.ts"), "lib/studio");
  assert.equal(projectArea("documentation/a.md"), "documentation");
});

test("a code citation must quote the cited lines of a tracked file", async () => {
  const name = require("node:path").basename(root);
  const ref = { codePath: "lib/studio/knowledge-agent/tools.ts", from: 1, to: 3, quote: 'import { zodToJsonSchema } from "zod-to-json-schema";' };
  assert.equal(await codeQuoteMatches([root], name, ref), true);
  assert.equal(await codeQuoteMatches([root], name, { ...ref, quote: "export const invented = 1;" }), false);
  assert.equal(await codeQuoteMatches([root], name, { ...ref, codePath: ".env.prod" }), false);
  assert.equal(await codeQuoteMatches([root], "other-folder", ref), false);
});
