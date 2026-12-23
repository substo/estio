import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { pilotCatalog } from "@/lib/build/pilot/setup-catalog";
import { libraryLinks } from "@/lib/build/pilot/library-links-api";
import { scanSources } from "@/lib/build/scanner";
import { setupPreview } from "@/lib/build/pilot/setup-api";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";
import { openOwnerVisit, ownerSession } from "./offline-owner.test.fixture";
import { ownerRecords } from "./owner-lookup-journey.test.fixture";

const setup = "POST /api/build/pilot-setup";
const gate = "DEARBUILD_OWNER_PILOT_SETUP_ENABLED";
const trial = "DEARBUILD_OWNER_LOOKUP_ONLY";

test("the released evidence catalog has valid references and distinct edition lookups", () => {
  const { release, features, decisions } = pilotCatalog;
  assert.equal(features.length, 40);
  assert.equal(decisions.length, 14);
  assert.equal(new Set(features.map(feature => feature.id)).size, 40);
  // The combined suite runs from a private archive without its own Git history.
  const sourceRepo = { cwd: process.env.DEARBUILD_TEST_SOURCE, encoding: "utf8" as const };
  const files = new Set(execFileSync("git", ["ls-tree", "-r", "--name-only", release], sourceRepo).split("\n"));
  const seen = new Set<string>();
  for (const feature of features) {
    for (const app of feature.app === "both" ? ["estio", "substo"] : [feature.app]) {
      for (const name of [feature.name, ...feature.aliases]) {
        const key = [app, feature.area, name.toLowerCase().replace(/\s+/g, " ")].join("/");
        assert.ok(!seen.has(key), key);
        seen.add(key);
      }
    }
  }
  for (const ref of [...features.flatMap(feature => [feature.source, feature.docs]), ...decisions.map(decision => decision.reference)]) {
    const [file, section] = ref.split("#");
    assert.ok(files.has(file), ref);
    if (!section) continue;
    const source = execFileSync("git", ["show", release + ":" + file], sourceRepo);
    assert.ok(source.split("\n").some(line => /^#{1,6} /.test(line) &&
      line.replace(/^#+ /, "").toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-") === section), ref);
  }
});

test("enrolled owner reviews and records pilot features and their own decision in Chrome", async t => {
  const bin = process.env.DEARBUILD_TEST_PG_BIN;
  assert.ok(bin, "Use a private PostgreSQL 17 installation");
  for (const key of [gate, trial, "DEARBUILD_OWNER_HISTORY_ENABLED", "DEARBUILD_OWNER_FILING_ENABLED",
    "DEARBUILD_REVIEW_ENVIRONMENT", "DEARBUILD_ASSOCIATION_REVIEW_KEY", "DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED"]) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  const owner = await ownerSession(t, async () => {
    const fixture = await buildTestDatabase(t, bin);
    const auth = await buildTestAdmin(t, fixture, "pilot-fixture-owner");
    fixture.sql("-f", "prisma/migrations/20261220110000_dearbuild_lookup_owner/migration.sql");
    return { ...fixture, ...auth };
  });
  const { db, session, post, fixture } = owner;
  const records = () => ownerRecords(fixture.sql);
  process.env[trial] = "1";
  await post(setup, { action: "preview" }, 404);
  process.env[gate] = "1";
  await post("POST /api/build", { action: "open" }, 403);
  await post("POST /api/build/product-identity", { action: "confirm-feature" }, 403);
  await post(setup, { action: "preview", projectId: "foreign" }, 400);
  const original = session.isAuthenticated;
  session.isAuthenticated = false;
  await post(setup, { action: "preview" }, 403);
  session.isAuthenticated = original;
  await db.buildProjectMember.updateMany({ data: { role: "REVIEWER" } });
  await post(setup, { action: "preview" }, 403);
  await db.buildProjectMember.updateMany({ data: { role: "OWNER" } });
  const before = records();

  const { page, next } = await openOwnerVisit(t, 390, owner, "?pilot-setup-fixture");
  assert.deepEqual((await next("GET /api/build")).output, { mode: "lookup-only", products: [] });
  const openButton = page.getByRole("button", { name: "Set up pilot" });
  await openButton.press("Enter");
  const proposed = setupPreview.parse((await next(setup)).output);
  assert.equal(proposed.status, "ready");
  assert.equal(proposed.features.length, 40);
  assert.equal(proposed.decisions.length, 14);
  assert.deepEqual(records(), before);
  await page.getByRole("heading", { name: "Set up the Estio and Substo pilot" }).waitFor();
  await page.locator("summary").filter({ hasText: "Review 40 features" }).press("Enter");
  await page.locator("summary").filter({ hasText: /^Import video$/ }).press("Enter");
  await page.getByText("Aliases · Add source, Import source", { exact: true }).waitFor();
  assert.ok((await page.getByRole("link", { name: "Shipped source" }).getAttribute("href"))?.includes(proposed.release));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  const confirm = { action: "confirm-features", digest: proposed.digest };
  await post(setup, { ...confirm, digest: "0".repeat(64) }, 409);
  await post(setup, { action: "approve-decision", digest: proposed.digest, decisionId: proposed.decisions[0].id,
    text: "Premature decision.", reason: "Confirm the subject first." }, 409);
  await db.buildNode.create({ data: { id: proposed.features[0].id, spec: { purpose: "occupied" } } });
  await post(setup, confirm, 409);
  assert.equal(await db.buildNode.count(), 1);
  await db.buildNode.delete({ where: { id: proposed.features[0].id } });
  assert.deepEqual(records(), before);

  fixture.sql("-c", `CREATE FUNCTION fail_setup_insert() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'fixture fail after insert' USING ERRCODE = 'XX000'; END $$;
    CREATE TRIGGER fail_setup_insert AFTER INSERT ON "BuildNode" FOR EACH STATEMENT EXECUTE FUNCTION fail_setup_insert()`);
  await post(setup, confirm, 503);
  assert.deepEqual(records(), before);
  fixture.sql("-c", 'DROP TRIGGER fail_setup_insert ON "BuildNode"; DROP FUNCTION fail_setup_insert()');

  await page.getByRole("button", { name: "Confirm 40 features" }).press("Enter");
  const confirmed = await next(setup);
  assert.deepEqual(confirmed.input, confirm);
  assert.equal(setupPreview.parse(confirmed.output).status, "confirmed");
  await next("GET /api/build");
  const stored = await db.buildNode.findMany({ orderBy: { id: "asc" } });
  assert.equal(stored.length, 40);
  assert.equal(stored.filter(({ spec }) => (spec as { app: string }).app !== "substo").length, 38);
  assert.equal(stored.filter(({ spec }) => (spec as { app: string }).app !== "estio").length, 34);
  assert.equal(await db.buildMemoryEvent.count(), 0);
  assert.deepEqual(records().filter(row => !row.startsWith("public.BuildNode|")),
    before.filter(row => !row.startsWith("public.BuildNode|")));
  await post(setup, confirm);
  assert.deepEqual(await db.buildNode.findMany({ orderBy: { id: "asc" } }), stored);

  await page.getByText("14 suggestions left · 0 recorded").waitFor();
  await page.locator("summary").filter({hasText:"Keep Estio and Substo login accounts separate"}).waitFor();
  await page.locator("summary").filter({ hasText: "Watched channels · Shared" }).press("Enter");
  const proposal = proposed.decisions.find(decision => decision.subjectId === "pilot-20261220-studio-watch-channel")!;
  await page.getByText(proposal.text, { exact: true }).waitFor();
  const decision = { text: "Keep saved channel links within Library.", reason: "Watching cannot grant monitoring access." };
  const draft = page.getByRole("textbox", { name: "Your decision" });
  assert.equal(await draft.inputValue(), "");
  await draft.fill(decision.text);
  await page.getByRole("textbox", { name: "Your reason" }).fill(decision.reason);
  await page.getByRole("button", { name: "Review my decision", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "Review your decision" }).waitFor();
  assert.equal(await db.buildMemoryEvent.count(), 0);
  await page.getByRole("button", { name: "Approve my decision", exact: true }).press("Enter");
  const approval = await next(setup);
  assert.deepEqual(approval.input, {
    action: "approve-decision", digest: proposed.digest, decisionId: proposal.id, ...decision,
  });
  assert.deepEqual(setupPreview.parse(approval.output).approved, [proposal.id]);
  await page.getByText("13 suggestions left · 1 recorded").waitFor();
  await page.getByText(/Original suggestion. See Product/).waitFor();
  const events = await db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } });
  assert.equal(events.length, 3);
  assert.deepEqual(events.map(event => [event.action, event.actor, event.actorId, event.app, event.text]),
    [["record", "owner", owner.admin.internalUserId, "both", decision.text],
      ["draft", "owner", owner.admin.internalUserId, "both", decision.text],
      ["accept", "owner", owner.admin.internalUserId, "both", null]]);
  await post(setup, approval.input);
  await post(setup, { ...(approval.input as object), text: "A different original" }, 409);
  assert.deepEqual(await db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } }), events);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildControl.count(), 0);

  delete process.env[gate];
  await post(setup, confirm, 404);
  const readOnly = await openOwnerVisit(t, 1280, owner);
  await readOnly.page.reload();
  const lookup = (await readOnly.next("GET /api/build")).output;
  assert.ok(lookup && typeof lookup === "object" && "products" in lookup && Array.isArray(lookup.products));
  assert.equal(lookup.products.length, 40);
  assert.equal(await readOnly.page.getByRole("button", { name: "Set up pilot" }).count(), 0);
  await readOnly.page.getByRole("button", { name: "Product", exact: true }).press("Enter");
  await readOnly.page.getByRole("combobox", { name: "Edition" }).selectOption("substo");
  await readOnly.page.getByRole("button", { name: /^Watched channels/ }).press("Enter");
  await readOnly.next("POST /api/build/product-memory");
  await readOnly.page.getByText(decision.text, { exact: true }).waitFor();
  assert.equal(await readOnly.page.getByRole("button", { name: /^Property listings/ }).count(), 0);
  await readOnly.page.getByRole("button", { name: /^Substo public Brand addresses/ }).waitFor();
  assert.deepEqual(records().filter(row => !/^public\.(BuildNode|BuildMemoryEvent)\|/.test(row)),
    before.filter(row => !/^public\.(BuildNode|BuildMemoryEvent)\|/.test(row)));

  // Keep the 40 existing products and their original confirmation history.
  Object.assign(process.env,{
    [gate]:"1", DEARBUILD_OWNER_HISTORY_ENABLED:"1", DEARBUILD_OWNER_FILING_ENABLED:"1",
    DEARBUILD_REVIEW_ENVIRONMENT:"production", DEARBUILD_ASSOCIATION_REVIEW_KEY:"a".repeat(64),
  });
  const {reconcile} = await import("@/lib/build/store");
  const file = "app/(main)/studio/(tenant)/library/page.tsx";
  await reconcile(owner.project,scanSources(proposed.release,[file],()=>"export default function Library(){return null}"));
  const review = {action:"review-library-links"};
  await post(setup,review,404);
  fixture.sql("-f","prisma/migrations/20261223030000_dearbuild_library_link_removal/migration.sql");
  process.env.DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED="1";
  let links=libraryLinks.parse(await post(setup,review));
  assert.deepEqual(links.features.map(f=>f.name),["Studio Library","Import video","Library search"]);
  assert.ok(links.features.every(f=>!f.linked));
  const command=(name:string)=>({action:"confirm-library-link",id:links.features.find(f=>f.name===name)!.id,
    fingerprint:links.fingerprint});
  const search=command("Library search");
  const add=command("Import video");
  await db.buildProjectMember.updateMany({data:{role:"REVIEWER"}});
  await post(setup,add,403);
  await db.buildProjectMember.updateMany({data:{role:"OWNER"}});
  await post(setup,add,409);
  links=libraryLinks.parse(await post(setup,review));
  links=libraryLinks.parse(await post(setup,command("Import video")));
  await post(setup,search,409);
  assert.deepEqual(links.features.filter(f=>f.linked).map(f=>f.name),["Import video"]);
  links=libraryLinks.parse(await post(setup,command("Library search")));
  assert.deepEqual(links.features.filter(f=>f.linked).map(f=>f.name),["Import video","Library search"]);
  assert.equal(await db.buildEdge.count(),2);
  assert.ok(links.features.every(f=>!("removable" in f) && !("removed" in f)));
  await reconcile(owner.project,scanSources("d".repeat(40),[file],()=>"export default function Library(){return 'change'}"));
  const stale=libraryLinks.parse(await post(setup,{...review,manage:true}));
  const earlier=stale.features.find(f=>f.name==="Library search");
  assert.ok(earlier?.renew && earlier.removable);
  const remove={action:"remove-library-link",manage:true,fingerprint:stale.fingerprint,id:earlier.id};
  const replies=await Promise.all([1,2].map(()=>owner.dispatch(setup,{
    method:"POST",url:"/api/build/pilot-setup",headers:{"content-type":"application/json"},
    body:JSON.stringify(remove),
  },[200,409])));
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
  assert.equal(await db.buildLibraryLinkRemoval.count(),1);
  assert.equal(await db.buildEdge.count(),1);
  assert.equal((await db.buildEdge.findFirstOrThrow()).toId,add.id);
  assert.equal(setupPreview.parse(await post(setup,{action:"preview"})).status,"confirmed");
  assert.deepEqual(await db.buildNode.findMany({where:{id:{in:stored.map(row=>row.id)}},orderBy:{id:"asc"}}),stored);
  assert.deepEqual(await db.buildMemoryEvent.findMany({orderBy:{position:"asc"}}),events);
  assert.equal(await db.buildJob.count(),0);
});
