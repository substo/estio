import assert from "node:assert/strict";
import test from "node:test";
import { readCode } from "./knowledge-read-code";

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
