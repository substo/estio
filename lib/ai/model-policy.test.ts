import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { currentCatalogDate, geminiThinkingBudget, modelFacts, reportedEfforts, supportsIO } from "./model-policy";

test("exact native input and output contracts do not promote preprocessing into model capabilities", () => {
  assert.equal(modelFacts("openai:gpt-5.4-future"), undefined);
  assert.equal(modelFacts("openai:gpt-5.4")?.webSearch, true);
  assert.equal(modelFacts("openai:gpt-4o-mini")?.webSearch, undefined);
  assert.equal(supportsIO("gemini-2.5-flash", ["text", "audio", "video"], "text"), true);
  assert.equal(supportsIO("gemini-2.5-flash", ["text"], "video"), false);
  assert.equal(supportsIO("openai:gpt-4o-mini", ["video"], "text"), false);
  assert.equal(supportsIO("openai:gpt-image-2", ["text", "image"], "image"), true);
  assert.equal(supportsIO("openai:whisper-1", ["audio"], "text"), true);
  assert.equal(supportsIO("openai:whisper-1", ["text"], "audio"), false);
  assert.equal(supportsIO("chatgpt_subscription:gpt-4o-mini", ["image"], "text"), false);
});

test("reject stale and future reports and restrict controls to confirmed model options", () => {
  const now = Date.now();
  assert.equal(currentCatalogDate(new Date(now - 48 * 3600000), now), false);
  assert.equal(currentCatalogDate(new Date(now + 1000), now), false);
  assert.deepEqual(reportedEfforts([{ reasoningEffort: "high" }, { reasoningEffort: "future" }, null]), ["high"]);
  assert.equal(geminiThinkingBudget("gemini-2.5-pro", 0), undefined);
  assert.equal(geminiThinkingBudget("gemini-2.5-pro", 128), 128);
  assert.equal(geminiThinkingBudget("gemini-2.5-flash-lite", 128), undefined);
  assert.equal(geminiThinkingBudget("gemini-2.5-flash-lite", 0), 0);
  assert.equal(geminiThinkingBudget("gemini-flash-latest", 0), undefined);
});

test("production adapters and callers use the policy for model literals and effort", () => {
  const violations: string[] = [];
  const literal = /\b[A-Z_]*MODEL[A-Z_]*\s*=(?!=)|\bmodel(?:Id|Name)?\s*[:=]\s*["'`]|(?:\|\||\?\?)\s*["'`]/i;
  const model = /["'`](?:openai:)?(?:gpt-|claude-|gemini-|whisper-)/i;
  const effort = /model_reasoning_effort\s*=\s*(?:\\?["'])?(?:none|minimal|low|medium|high|xhigh)|--effort["']\s*,\s*["']|reasoning:\s*\{\s*effort:\s*["']|thinkingBudget:\s*\d+/;
  for (const root of ["app", "components", "lib"]) {
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(name) || /\.(?:test|spec|postgres)\.|(?:^|\/)(?:tests?|__tests__|fixtures|build|platform-health)\//.test(name)) continue;
      const path = root + "/" + name;
      // Pricing scrapes a list of rates and makes no selection.
      if (path === "lib/ai/model-policy.ts" || path === "lib/ai/openai-pricing.ts") continue;
      readFileSync(path, "utf8").split("\n").forEach((line, i) => {
        if (/^\s*(?:\/\/|\*)/.test(line)) return;
        if ((literal.test(line) && model.test(line)) || effort.test(line)) violations.push(path + ":" + (i + 1));
      });
    }
  }
  assert.deepEqual(violations, []);
});
