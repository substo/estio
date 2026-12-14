import assert from "node:assert/strict";
import test, { mock } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readSpendingLimits } from "@/lib/studio/ai-settings-policy";

(globalThis as { React?: typeof React }).React = React;

test("the spending form exposes separate permission and distinguishes a zero cap from a blank cap", async () => {
  mock.module(new URL("./actions.ts", import.meta.url).href, { namedExports: {
    saveBudgetAction: async () => ({}), saveAiKeyAction: async () => ({}), removeAiKeyAction: async () => ({}),
  } });
  const { BudgetForm } = await import("./key-budget-forms");
  const html = renderToStaticMarkup(createElement(BudgetForm, { locationId: "loc_1", budget: { capMicros: 25_500_000, spentMicros: 0, heldMicros: 0, month: "2026-12-01" } }));
  for (const field of ["monthlyBudget", "dailyBudget", "openaiMonthlyBudget", "geminiMonthlyBudget", "paidFallbackEnabled"]) {
    assert.match(html, new RegExp(`name="${field}"`));
  }
  assert.doesNotMatch(html, /checked=""/);
  const form = new FormData();
  form.set("monthlyBudget", "25.50");
  form.set("dailyBudget", "0");
  assert.deepEqual(readSpendingLimits(form), {
    monthlyMicros: 25_500_000, dailyMicros: 0, openaiMonthlyMicros: null, geminiMonthlyMicros: null, paidFallbackEnabled: false,
  });
  form.set("paidFallbackEnabled", "on");
  assert.equal(readSpendingLimits(form).paidFallbackEnabled, true);
});
