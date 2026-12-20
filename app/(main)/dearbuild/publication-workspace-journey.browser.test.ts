import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter, once } from "node:events";
import test, { type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { Route } from "playwright";
import { ownerLookup } from "@/lib/build/owner-lookup-api";
import { publicationSummaryFor, type PublicationEdition } from "@/lib/build/publication-summary-api";
import { publicationHistory } from "@/lib/build/publication-summary-journey.test.fixture";
import { call, denied, open, origin, pollingStopped } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const heading = "Compare source changes";
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", lookup = "DEARBUILD_OWNER_LOOKUP_ONLY";
const earlier = "DEARBUILD_PUBLICATION_EARLIER_ID", later = "DEARBUILD_PUBLICATION_LATER_ID";
const key = "DEARBUILD_PUBLICATION_KEY", keyId = "DEARBUILD_PUBLICATION_KEY_ID";
type Fixture = Awaited<ReturnType<typeof publicationHistory>>;

// Restore just the private schema into the same disposable cluster. Its immutable
// trigger depends on the public schema. Leave the capture tables inaccessible.
async function restoredHistory(t: TestContext, tools: string) {
  const fixture = await publicationHistory(t, tools);
  const { run, state } = fixture;
  const before = state();
  const socket = run("SHOW unix_socket_directories");
  assert.match(socket, /^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/);
  assert.equal(run("SHOW listen_addresses"), "");
  assert.equal(run("SHOW port"), "55439");
  const connection = ["-h", socket, "-p", "55439", "-U", "fixture", "-d", "postgres"];
  const options = { timeout: 10_000, env: { NODE_ENV: "test" as const, PATH: process.env.PATH, LC_ALL: "C" } };
  const dump = execFileSync(tools + "/pg_dump", [...connection, "-Fc", "-n", "publication_history"], options);
  run(`ALTER SCHEMA publication_history RENAME TO captured;
    REVOKE USAGE ON SCHEMA captured FROM estio_review_app`);
  execFileSync(tools + "/pg_restore", [...connection, "--single-transaction", "--exit-on-error"],
    { ...options, input: dump });
  assert.equal(state(), before);
  run(`GRANT SELECT ON "BuildNode", "BuildEdge", "BuildControl" TO estio_review_app;
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  return fixture;
}

async function visit(t: TestContext, fixture: Fixture, width: number) {
  const { GET } = await import("../../api/build/route");
  const { POST } = await import("../../api/build/product-memory/route");
  const routes: Route[] = [];
  const events = new EventEmitter();
  const { page, documents } = await open(t, { width, network: async route => {
    routes.push(route);
    events.emit("request");
  } });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  const product = page.getByRole("heading", { name: "Product", exact: true });
  const trigger = page.locator("[data-publication-summary]");
  const dialog = page.getByRole("dialog", { name: heading });
  const select = dialog.getByRole("combobox", { name: "Edition" });
  const names = dialog.getByRole("list", { name: "Features with possible impact" }).locator("dl dd");
  const { history, times, checkPublic } = fixture;
  const privateInputs = [...history.pairs.original, ...history.pairs.rollback, history.key, history.keyId];
  const noInputs = (text: string) => assert.ok(!privateInputs.some(value => text.includes(value)), "Private selection disclosed");
  let count = 0;
  async function quiet() {
    await page.clock.runFor(100);
    assert.equal(documents(), 1);
    assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), count);
    assert.equal(routes.length, count);
    noInputs(await page.content());
    return count;
  }

  // Dispatch only the expected browser request. Hold completed responses in Node
  // so database authorization and delivery to the access boundary are separate.
  async function dispatch(edition?: PublicationEdition, status = 200) {
    const index = count++;
    const path = edition ? "/api/build/product-memory" : "/api/build";
    const input = edition ? { action: "publication-summary", edition } : null;
    await call(page, index, path, input);
    if (!routes[index]) await once(events, "request", { signal: AbortSignal.timeout(5000) });
    const route = routes[index], browser = route.request();
    assert.equal(browser.url(), origin + path);
    assert.equal(browser.method(), edition ? "POST" : "GET");
    assert.equal(browser.postData(), input ? JSON.stringify(input) : null);
    const options = await page.evaluate(i => {
      const { mode, cache, redirect, headers } = window.dearBuildFixture.calls[i];
      return { mode, cache, redirect, headers };
    }, index);
    assert.deepEqual(options, { mode: "same-origin", cache: "no-store", redirect: "error",
      headers: edition ? { "content-type": "application/json" } : {} });
    const headers = await browser.allHeaders();
    assert.equal(headers.origin, edition ? origin : undefined);
    // Chrome can pause before attaching Fetch Metadata. Derive absent fields
    // from the verified URL and fetch options. Preserve any supplied values.
    assert.equal(new URL(page.url()).origin, origin);
    const request = fixture.request({ url: "https://estio.co" + path, method: browser.method(), body: browser.postData(),
      headers: { ...headers, host: "estio.co", origin: edition ? "https://estio.co" : null,
        "sec-fetch-site": headers["sec-fetch-site"] ?? "same-origin", "sec-fetch-mode": headers["sec-fetch-mode"] ?? options.mode!,
        "content-type": headers["content-type"] ?? null, "x-forwarded-host": "estio.co",
        "x-forwarded-proto": "https", "x-forwarded-port": "443", "x-studio-tenant": null,
        cookie: "__session=private-cookie" } });
    const response = await (edition ? POST(request) : GET(request));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), edition ? "private, no-store" : "no-store");
    const body = await response.text();
    const wire = JSON.stringify([...response.headers]) + body;
    noInputs(wire);
    checkPublic(JSON.stringify([...response.headers]));
    if (edition) checkPublic(body);
    const value = JSON.parse(body);
    async function deliver() {
      // The boundary aborts the fetch on 403 before reading its body. In that
      // case wait for the denial UI instead of a network completion event.
      const finished = status === 200 ? page.waitForEvent("requestfinished", item => item === browser) : undefined;
      await route.fulfill({ status, headers: Object.fromEntries(response.headers), body });
      await finished;
      await quiet();
    }
    return { value, deliver };
  }

  async function snapshot(expected?: object) {
    const { value, deliver } = await dispatch();
    if (expected) assert.ok(isDeepStrictEqual(value, expected), "Unexpected Workspace disclosure");
    else assert.ok(Array.isArray(value.nodes) && Array.isArray(value.jobs) && !("publicationComparison" in value));
    await deliver();
    return value;
  }
  async function enter() {
    await trigger.press("Enter");
    await select.waitFor();
    assert.equal(await dialog.locator("time, details").count(), 0);
    await quiet();
  }
  async function begin(edition: PublicationEdition, expected: "original" | "rollback" | "denied" = "original") {
    if (await select.inputValue() !== edition) {
      await select.selectOption(edition);
      assert.equal(await dialog.locator("time, details").count(), 0);
    }
    await quiet();
    await dialog.getByRole("button", { name: /^(Read|Refresh) comparison$/ }).press("Enter");
    await dialog.getByText("Reading comparison…").waitFor();
    const { value, deliver } = await dispatch(edition, expected === "denied" ? 403 : 200);
    if (expected === "denied") {
      assert.deepEqual(value, { error: "Forbidden" });
      return deliver;
    }
    const rollback = expected === "rollback";
    const observed = rollback ? times.slice(1) : times.slice(0, 2);
    const gaps = rollback ? ["link-unknown"] : [];
    const feature = (name: string, revision: number) => ({
      name, revision, evidence: [{ source: "dependency", link: "owner-described" }],
    });
    const estio = edition === "estio";
    const pair = estio ? [feature("Add source", 1), feature("Import video", 2)]
      : [feature("Browse library", 1), feature("Browse library", 1)];
    assert.deepEqual(publicationSummaryFor(edition).parse(value), {
      edition, deployment: "unknown", behavior: "unknown", linksAtPublication: "unknown", ownerIntent: "unassessed",
      status: rollback ? "incomplete" : "possible-impact",
      earlier: { observedAt: observed[0], gaps }, later: { observedAt: observed[1], gaps },
      features: rollback ? [] : [{ earlier: pair[0], later: pair[1] }],
    });
    return deliver;
  }

  async function read(edition: PublicationEdition, pair: "original" | "rollback" = "original") {
    const deliver = await begin(edition, pair);
    await deliver();
  }
  async function shown(expected: string[], observed = times.slice(0, 2)) {
    await dialog.getByText(/Deployment, app behavior, and links at publication are unknown/).waitFor();
    assert.deepEqual(await names.allTextContents(), expected);
    assert.deepEqual(await dialog.locator("time").evaluateAll(nodes => nodes.map(n => n.getAttribute("datetime"))), observed);
    checkPublic(await dialog.evaluate(node => node.outerHTML));
    assert.equal(await dialog.locator("a, form, textarea, input").count(), 0);
    assert.deepEqual(await dialog.locator("button").evaluateAll(buttons =>
      buttons.map(button => button.getAttribute("aria-label") ?? button.textContent)), ["Close", "Refresh comparison"]);
    assert.equal(await dialog.locator("select").count(), 1);
    assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await quiet();
  }
  async function withdrawn() {
    await product.waitFor();
    await trigger.waitFor({ state: "detached" });
    await dialog.waitFor({ state: "detached" });
    const markup = await page.content();
    assert.ok(!times.some(time => markup.includes(time)));
    assert.ok(!markup.includes(heading));
    await quiet();
  }
  return { page, product, trigger, dialog, snapshot, enter, begin, read, shown, withdrawn, dispatch, quiet };
}

test("Workspace reads restored publication history through both owner handlers", { skip: !bin, timeout: 90_000 }, async t => {
  for (const name of [memory, lookup, earlier, later, key, keyId]) {
    const saved = process.env[name];
    delete process.env[name];
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  const fixture = await restoredHistory(t, bin!);
  const { run, state, history, times } = fixture;
  const before = state();
  const { default: db } = await import("@/lib/db");
  const original = db.$transaction;
  let transactions = 0;
  db.$transaction = new Proxy(original, { apply(method, receiver, args) {
    transactions++;
    return Reflect.apply(method, receiver, args);
  } });
  t.after(() => { db.$transaction = original; });
  const selectPair = (pair: "original" | "rollback") => {
    [process.env[earlier], process.env[later]] = history.pairs[pair];
  };
  const membership = (active: boolean) => run(`UPDATE "BuildProjectMember" SET "revokedAt" = ${active ? "NULL" : "now()"}
    WHERE "projectId" = 'estio-pilot' AND "userId" = 'private-admin'`);
  let baseline: object;
  await t.test("no setup leaves only the regular Workspace poll", async t => {
    const { page, snapshot, withdrawn } = await visit(t, fixture, 1440);
    baseline = await snapshot();
    await withdrawn();
    await page.clock.fastForward(15_000);
    await snapshot(baseline);
    await withdrawn();
    assert.equal(transactions, 0);
    assert.equal(state(), before);
  });
  await t.test("the lookup trial shows Product without a comparison or speculative reads", async t => {
    process.env[lookup] = "1";
    const { page, dispatch, withdrawn } = await visit(t, fixture, 390);
    const { value, deliver } = await dispatch();
    assert.deepEqual(ownerLookup.parse(value).products.map(p => p.name).sort(), ["Browse library", "Import video"]);
    await deliver();
    await withdrawn();
    await page.clock.fastForward(31_000);
    await withdrawn();
    assert.equal(transactions, 0);
    assert.equal(state(), before);
  });

  delete process.env[lookup];
  Object.assign(process.env, { [memory]: "1", [keyId]: history.keyId, [key]: history.key });
  selectPair("original");
  const granted = { ...baseline!, publicationComparison: true };
  await t.test("the owner requests each edition and the server selects the rollback pair", async t => {
    const { page, snapshot, enter, dialog, read, shown, quiet } = await visit(t, fixture, 390);
    await snapshot(granted);
    await enter();
    await page.clock.fastForward(15_000);
    await snapshot(granted);
    assert.equal(transactions, 0);
    await read("estio");
    await shown(["Add source", "Import video"]);
    await dialog.getByText("The same feature had different names in these observations.").waitFor();
    await dialog.getByText("Page links and revisions").press("Enter");
    await dialog.getByText("Product revision 1").waitFor();
    await dialog.getByText("Product revision 2").waitFor();
    assert.equal(await dialog.getByText(/The page uses changed code.*An owner described/).count(), 2);
    await quiet();
    await read("substo");
    await shown(["Browse library", "Browse library"]);
    selectPair("rollback");
    await read("estio", "rollback");
    await shown([], times.slice(1));
    await dialog.getByText(/Some links are uncertain.*no supported feature links/).waitFor();
    assert.equal(await dialog.getByText("We could not confirm a page link or a feature name.").count(), 2);
    assert.equal(transactions, 9); // Two map reads and one comparison per request.
    assert.equal(state(), before);
  });

  selectPair("original");
  await t.test("only the received poll withdraws the open result and a late success cannot restore it", async t => {
    const { page, snapshot, enter, begin, read, shown, dispatch, withdrawn, trigger } = await visit(t, fixture, 1440);
    await snapshot(granted);
    await enter();
    const delayed = await begin("estio");
    await read("substo");
    await shown(["Browse library", "Browse library"]);
    membership(false);
    await page.clock.fastForward(5000);
    await shown(["Browse library", "Browse library"]);
    await page.clock.fastForward(10_000);
    const poll = await dispatch();
    assert.ok(isDeepStrictEqual(poll.value, baseline));
    assert.equal(await trigger.count(), 1);
    await shown(["Browse library", "Browse library"]);
    await poll.deliver();
    await withdrawn();
    await delayed();
    await withdrawn();
    assert.equal(state(), before);
  });

  await t.test("a pending success cannot enter a new grant even for the same edition", async t => {
    membership(true);
    const { page, snapshot, enter, begin, withdrawn, dialog, quiet } = await visit(t, fixture, 390);
    await snapshot(granted);
    await enter();
    const delayed = await begin("estio");
    membership(false);
    await page.clock.fastForward(15_000);
    await snapshot(baseline);
    await withdrawn();
    membership(true);
    await page.clock.fastForward(15_000);
    await snapshot(granted);
    await enter();
    await dialog.getByRole("combobox", { name: "Edition" }).selectOption("estio");
    await delayed();
    assert.equal(await dialog.locator("time, details").count(), 0);
    await dialog.getByRole("button", { name: "Read comparison" }).waitFor();
    await quiet();
    assert.equal(state(), before);
  });

  await t.test("a stale grant cannot authorize a POST and a late 403 closes the private Workspace", async t => {
    membership(true);
    const { page, snapshot, enter, begin, read, shown, dialog, product, quiet } = await visit(t, fixture, 1440);
    await snapshot(granted);
    await enter();
    await read("estio");
    await shown(["Add source", "Import video"]);
    membership(false);
    const prior = transactions;
    const refusal = await begin("estio", "denied");
    assert.equal(transactions, prior);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await product.waitFor();
    await refusal();
    await denied(page);
    assert.doesNotMatch(await page.content(), /Add source|Import video|Browse library|Compare source changes/);
    await pollingStopped(page, await quiet());
    assert.equal(state(), before);
  });
});
