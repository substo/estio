import assert from "node:assert/strict";
import test, { mock } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReviewedTranscriptionAttempt } from "@/lib/studio/transcription-reconciliation";

(globalThis as { React?: typeof React }).React = React;

const attempt: ReviewedTranscriptionAttempt = {
  id: "usage", job_id: "job", usage_id: "usage", operation: "knowledge_synthesis",
  idea_review_id: null, upload_id: null, chunk_index: null, duration_seconds: null,
  status: "reserved", review_version: 1, billing_outcome: null, replacement_authorized: false,
  created_at: "2026-12-14T06:00:00Z", can_replace: true, active_lease: false,
  provider: "openai", model: "fixture-model",
};
let rows: ReviewedTranscriptionAttempt[] = [];

mock.module("@/lib/studio/route-context", { namedExports: { studioRouteParams: async () => ({ locationId: "fixture" }) } });
mock.module("@/lib/studio/transcription-reconciliation", { namedExports: {
  listStudioTranscriptionReviews: async () => ({ attempts: rows, events: [], usage: [], hasMore: false }),
} });
mock.module("next/navigation", { namedExports: { useRouter: () => ({}), notFound: () => assert.fail("Fixture must have access") } });
mock.module(new URL("../../../_components/studio-tenant-context.tsx", import.meta.url).href, {
  namedExports: { useStudioTenantHeaders: () => ({}) },
});

test("Jobs shows separate synthesis billing and replacement controls when the lease permits review", async () => {
  const { default: Page } = await import("./page");
  const render = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
  assert.match(await render(), /No uncertain or in-flight AI attempts/);
  rows = [{ ...attempt, active_lease: true }];
  assert.match(await render(), /lease expires/);
  assert.doesNotMatch(await render(), /Record billing evidence/);
  rows = [attempt];
  const pending = await render();
  assert.match(pending, /Knowledge synthesis/);
  assert.match(pending, /fixture-model/);
  assert.match(pending, /Record billing evidence/);
  assert.doesNotMatch(pending, /Authorize summary replacement/);
  rows = [{ ...attempt, review_version: 2, status: "settled", billing_outcome: "billed" }];
  const billed = await render();
  assert.match(billed, /Authorize summary replacement/);
  assert.doesNotMatch(billed, /Record billing evidence|queue job/);
});
