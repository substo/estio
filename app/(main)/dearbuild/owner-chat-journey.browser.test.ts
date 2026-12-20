import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { reviewFixture, origin } from "@/lib/build/review-authority.test.fixture";
import { open } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Home sends a question, reload resumes the same chat and revocation clears the workspace", { skip: !bin }, async t => {
  const { request, sql, db } = await reviewFixture(t, bin!);
  sql("-f", "prisma/migrations/20261220120000_dearbuild_owner_chat/migration.sql");
  sql("-f", "prisma/migrations/20261220130000_dearbuild_chat_tasks/migration.sql");
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const model = "test-model", secret = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_OWNER_PILOT_SETUP_ENABLED: "1",
    DEARBUILD_CHAT_RELAY_SECRET: secret, DEARBUILD_CHAT_MODELS: model, DEARBUILD_OWNER_CHAT_ENABLED: "1"
  });
  const catalog = await import("../../api/build/route");
  const chat = await import("../../api/build/owner-chat/route");
  const panels = await import("../../api/build/owner-panels/route");
  const setup = await import("../../api/build/pilot-setup/route");
  const worker = await import("../../api/build/chat-relay/route");
  const headers = {
    "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
    "x-forwarded-port": "443", "x-studio-tenant": null, cookie: "__session=fixture"
  };
  const prepare = (input: unknown) => setup.POST(request({ url: origin + "/api/build/pilot-setup", headers, body: JSON.stringify(input) }));
  const { digest } = await (await prepare({ action: "preview" })).json();
  assert.equal((await prepare({ action: "confirm-features", digest })).status, 200);
  async function relay(input: unknown) {
    const response = await worker.POST(new Request(origin + "/api/build/chat-relay", {
      method: "POST",
      headers: { host: "estio.co", authorization: "Bearer " + secret, "content-type": "application/json" }, body: JSON.stringify(input)
    }));
    assert.equal(response.status, 200);
    return response.json();
  }
  const poll = { action: "poll", models: [model] };
  await relay(poll);
  const routes = new Map<string, (r: Request) => Promise<Response>>([
    ["GET /api/build", catalog.GET], ["GET /api/build/owner-panels", panels.GET],
    ["POST /api/build/owner-chat", chat.POST], ["POST /api/build/pilot-setup", setup.POST],
  ]);
  const { page } = await open(t, {
    width: 1366, ownerDashboard: true, search: "?pilot-setup-fixture", network: async route => {
      const incoming = route.request(), url = new URL(incoming.url());
      const handler = routes.get(incoming.method() + " " + url.pathname);
      assert.ok(handler, url.pathname);
      const response = await handler(request({ url: origin + url.pathname + url.search, method: incoming.method(), headers, body: incoming.postData() }));
      await route.fulfill({ status: response.status, body: await response.text(), contentType: "application/json" });
    }
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Settings").click();
  await page.getByRole("combobox", { name: "Model for new chats" }).selectOption(model);
  await button("Home").click();
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("estio");
  await page.getByRole("textbox", { name: "Question", exact: true }).fill("How does the Studio Library work?");
  await button("Send question").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const ticket = await relay(poll);
  const { id, claim } = ticket;
  const delivery = { id, claim, thread: "fixture-thread" };
  const { prompt } = await relay({ ...delivery, action: "release" });
  assert.match(prompt, /How does the Studio Library work\?$/);
  await relay({ ...delivery, action: "finish", run: "test-run", answer: "Check the source first." });
  await page.clock.runFor(3500);
  await page.getByText("Check the source first.", { exact: true }).waitFor();
  await page.reload();
  await button("Chats").click();
  await page.getByRole("button", { name: /How does the Studio Library/ }).click();
  await page.getByRole("textbox", { name: "Reply" }).fill("Which source?");
  await button("Send reply").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const second = await relay(poll);
  assert.deepEqual(second.prior, { thread: delivery.thread, run: "test-run" });
  assert.equal(second.conversation, ticket.conversation);
  sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
  await page.clock.runFor(4000);
  await page.getByText("DearBuild access denied", { exact: true }).waitFor();
  assert.equal(await page.getByText("Which source?").count(), 0);
  assert.equal(await db.buildJob.count(), 0);
});
