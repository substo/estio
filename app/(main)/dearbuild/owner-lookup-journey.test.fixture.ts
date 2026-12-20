import assert from "node:assert/strict";
import type { buildTestDatabase } from "@/lib/build/test-postgres";
import type { openOwnerVisit } from "./offline-owner.test.fixture";

export const question = "What should happen if I add the same video URL twice?";

// Compare every fixture table, including private evidence outside the Prisma schema.
export function ownerRecords(sql: Awaited<ReturnType<typeof buildTestDatabase>>["sql"]) {
  const query = sql("-Atc", `SELECT string_agg(format(
    'SELECT %L, jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)) FROM %I.%I r',
    schemaname || '.' || tablename, schemaname, tablename), ' UNION ALL ' ORDER BY schemaname, tablename)
    FROM pg_tables WHERE schemaname IN ('public', 'review_admission', 'guidance_evidence')`).toString();
  return sql("-Atc", query + " ORDER BY 1").toString().trim().split("\n");
}

type Visit = Awaited<ReturnType<typeof openOwnerVisit>>;
type Target = { id: string; revision: number };
const name = "Import video", alias = "Add source";

export async function openLibraryLookup({ page, next }: Visit, { id, revision }: Target) {
  const initial = await next("GET /api/build");
  assert.equal(initial.input, null);
  assert.deepEqual(initial.output, { mode: "lookup-only", products: [
    { id, revision, name, kind: "feature", app: "both", primaryArea: "Studio" },
  ] });
  await page.getByRole("button", { name: "Product", exact: true }).press("Enter");
  await page.getByRole("button", { name: /^Import video/ }).waitFor();
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("estio");
}

export async function selectLibraryAlias({ page, next }: Visit, { id }: Target) {
  const search = page.getByRole("searchbox", { name: "Name, alias or subject link" });
  await search.fill(alias);
  await search.press("Enter");
  const link = await next("POST /api/build/product-link");
  assert.deepEqual(link.input, { alias, app: "estio" });
  assert.deepEqual(link.output, { kind: "subject", id, primaryArea: "Studio" });
  await page.getByRole("heading", { name, exact: true }).waitFor();
}

export async function findLibraryProduct(visit: Visit, target: Target) {
  await openLibraryLookup(visit, target);
  await selectLibraryAlias(visit, target);
}
