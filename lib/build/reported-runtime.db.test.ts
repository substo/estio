import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, generateKeyPairSync, sign, randomBytes, randomUUID } from "node:crypto";
import { digest, wireFields, wireHeader, wireMessage, wireRecord } from "../auth/review-wire";
import test from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { launchHeader } from "../auth/dearbuild-review-http";
import type { Publication } from "./release-publication";
import { body, installReviewLocks, locationId, member, origin, reviewFixture, team } from "./review-authority.test.fixture";
import { reportHeader } from "../auth/dearbuild-review-http";
import { webFixture } from "./serving-review-evidence.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const blue: Publication = { slot: "blue", revision: "a".repeat(40), buildId: "blue_1",
  fingerprint: "b".repeat(64), at: "2026-12-20T13:00:00.123456+00:00" };
const green: Publication = { ...blue, slot: "green", buildId: "green_2", fingerprint: "c".repeat(64),
  at: "2026-12-20T14:00:00+00:00" };
const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const selection = "active_location_id=" + locationId;
const proofHeader = "x-dearbuild-review-proof";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const random = () => randomBytes(32).toString("hex");
test("the actual page and POST require a signed request for this release", { skip: !bin }, async t => {
  const { sql, url, request, ambient, blocked } = await reviewFixture(t, bin!, "reported");
  sql("-c", "GRANT SELECT (realm, subject, state) ON access_request TO serving");
  const web = await webFixture(t);
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  process.env[enabled] = "1";
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  sql("-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261221150000_dearbuild_review_ingress/migration.sql");
  const claim="review_admission.claim_ingress(text,text,bigint)";
  for(const role of ["estio_review_app","estio_review_operator","serving"]) {
    assert.equal(run(`SELECT has_table_privilege('${role}','review_admission.ingress','SELECT,INSERT,UPDATE,DELETE')
      OR has_function_privilege('${role}','${claim}','EXECUTE')`),"f");
  }
  run(`${member}; GRANT USAGE ON SCHEMA studio TO estio_review_app;
    GRANT SELECT ON studio.platform_profile_deletions, "Location", "UserLocationRole", "_LocationToUser" TO estio_review_app;
    GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
    GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
    GRANT EXECUTE ON FUNCTION review_admission.claim_ingress(text,text,bigint) TO estio_review_app;
    GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator`);
  run(`GRANT USAGE ON SCHEMA studio TO serving;
    GRANT SELECT ON studio.platform_profile_deletions, "Location", "UserLocationRole", "_LocationToUser" TO serving;
    REVOKE ALL ON "BuildReviewLaunch","BuildReviewTicket","BuildReviewNote" FROM serving`);
  installReviewLocks(sql);
  const operator = new PrismaClient({ datasourceUrl: url.replace("estio_review_app@", "estio_review_operator@") });
  t.after(() => operator.$disconnect());
  const close = async (tx: Prisma.TransactionClient = operator) =>
    (await tx.$queryRaw<{ token: string }[]>`SELECT review_admission.close_gate()::text AS token`)[0].token;
  let current = green, generation = "";
  async function publish(next: Publication) {
    const token = await close();
    if (next !== current) await web.publish(next, current);
    const input = JSON.stringify({ published: next, marker: next.revision, activePort: next.slot === "blue" ? 3001 : 3002,
      uncached: next });
    await operator.$executeRaw`SELECT review_admission.open_gate(${token}::uuid, ${input})`;
    current = next;
    // Simulate the operator handing the new generation to both observers once, at opening.
    generation = run("SELECT replace(generation::text, '-', '') FROM review_admission.gate");
    assert.match(generation, /^[a-f0-9]{32}$/);
  }

  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const {reportedObserver}=await import("./reported-ingress");
  const {reportedDocument}=await import("./reported-runtime");
  const {POST}=await import("../../app/api/build/review/route");
  const listener=()=>reportedObserver(publicKey, record=>record.routed.buildId===current.buildId);
  let observe=listener();
  const oldMode=process.env.DEARBUILD_REPORTED_SELECTION_ENABLED;
  const oldSecret=process.env.DEARBUILD_REPORTED_LAUNCH_KEY;
  process.env.DEARBUILD_REPORTED_SELECTION_ENABLED="1";
  process.env.DEARBUILD_REPORTED_LAUNCH_KEY=random();
  t.after(()=>{
    if (oldMode===undefined) delete process.env.DEARBUILD_REPORTED_SELECTION_ENABLED;
    else process.env.DEARBUILD_REPORTED_SELECTION_ENABLED=oldMode;
    if (oldSecret===undefined) delete process.env.DEARBUILD_REPORTED_LAUNCH_KEY;
    else process.env.DEARBUILD_REPORTED_LAUNCH_KEY=oldSecret;
  });

  type Change={ extra?:Record<string,string|null>; token?:string; content?:string; original?:string; stale?:boolean };
  function incoming(action:string, bytes:string, options:Change={}) {
    const home=action==="open", render=action==="render";
    const path=home?"/dearbuild":render?page.path:"/api/build/review";
    const method=home?"GET":"POST";
    const port=current.slot==="blue"?3001:3002;
    const req=request({url:"https://localhost:"+port+path,method,body:home?null:bytes,
      headers:{"sec-fetch-mode":render || home?"navigate":"same-origin","sec-fetch-site":"same-origin",
        "sec-fetch-dest":render || home?"document":"empty", cookie:selection,
        referer:origin+(["issue","begin","cancel","render","open"].includes(action)?"/dearbuild":page.path),
        "x-forwarded-host":"estio.co","x-forwarded-port":"443","x-forwarded-proto":"https",
        "x-dearbuild-review-action":home || render ? null : action, "x-studio-tenant":home || render?null:locationId,
        "content-type":home?null:render?"text/plain":action==="begin"||action==="collect"?"text/plain;charset=UTF-8":"application/json",
        "content-length":home?null:String(Buffer.byteLength(bytes)),...options.extra}});
    const raw=[...req.headers].flat();
    const record=wireRecord.parse({target:options.original??method+" "+origin+path,
      generation:options.stale?"f".repeat(32):generation,routed:current,nonce:random().slice(0,32),
      issued:Date.now(),fields:wireFields(raw),content:options.content??digest(bytes)});
    const data=Buffer.from(JSON.stringify(record)).toString("base64url");
    const token=options.token??data+"."+sign(null,wireMessage(data),privateKey).toString("base64url");
    const socket={localAddress:"127.0.0.1",remoteAddress:"127.0.0.1",localPort:port};
    const message=Object.assign(new PassThrough(),{url:path,method,socket,rawHeaders:[...raw,wireHeader,token],
      headers:{...Object.fromEntries(req.headers),[wireHeader]:token},complete:true});
    const result=Object.assign(new EventEmitter(),{req:message,socket});
    observe(message as unknown as IncomingMessage,result as unknown as ServerResponse);
    if (render) message.end(Buffer.from(bytes));
    if (home) ambient().set("x-estio-initial-document","continued:/dearbuild");
    assert.ok(!message.rawHeaders.includes(token));
    return {req,token};
  }
  const post=(action:string, bytes=body, options:Change={})=>POST(incoming(action,bytes,options).req);
  await publish(blue);
  const {reviewDatabase}=await import("./review-database");
  const password=random();
  const oldPassword=process.env.DEARBUILD_REVIEW_DB_PASSWORD;
  process.env.DATABASE_URL=url.replace("estio_review_app@","serving@");
  delete process.env.DEARBUILD_REVIEW_DB_PASSWORD;
  await t.test("reported admission never uses the general pool or a replaced credential", async()=>{
    const dashboard={path:"/dearbuild",searchParams:{}} as const;
    incoming("open","");
    assert.equal(await reportedDocument(dashboard),null);
    assert.throws(reviewDatabase);
    process.env.DEARBUILD_REVIEW_DB_PASSWORD=process.env.DEARBUILD_REPORTED_LAUNCH_KEY;
    assert.throws(reviewDatabase);
    process.env.DEARBUILD_REVIEW_DB_PASSWORD=password;
    const source=process.env.DATABASE_URL!;
    for(const bad of [url,source+"&schema=other",source+"&schema=public&schema=public",source+"&pgbouncer=true"]) {
      process.env.DATABASE_URL=bad;
      assert.throws(reviewDatabase);
    }
    process.env.DATABASE_URL=source;
    const client=reviewDatabase();
    t.after(()=>client.$disconnect());
    const [row]=await client.$queryRaw<{login:string}[]>`SELECT session_user::text AS login`;
    assert.equal(row.login,"estio_review_app");
    process.env.DEARBUILD_REVIEW_DB_PASSWORD=random();
    incoming("open","");
    assert.equal(await reportedDocument(dashboard),null);
    process.env.DEARBUILD_REVIEW_DB_PASSWORD=password;
    assert.equal(client,reviewDatabase());
  });
  t.after(()=>{
    process.env.DATABASE_URL=url;
    if(oldPassword===undefined) delete process.env.DEARBUILD_REVIEW_DB_PASSWORD;
    else process.env.DEARBUILD_REVIEW_DB_PASSWORD=oldPassword;
  });
  await t.test("the home request is private, signed, current and single use",async()=>{
    const dashboard={path:"/dearbuild",searchParams:{}} as const;
    incoming("open","",{token:"fake"});
    assert.equal(await reportedDocument(dashboard),null);
    const {token}=incoming("open","");
    assert.equal((await reportedDocument(dashboard))?.hint.location,locationId);
    assert.equal(await reportedDocument(dashboard),null);
    incoming("open","",{token});
    assert.equal(await reportedDocument(dashboard),null);
    // A restart loses the process replay cache, but the original signature
    // remains within its 15-second acceptance window.
    observe=listener();
    incoming("open","",{token});
    assert.equal(await reportedDocument(dashboard),null);
    incoming("open","");
    assert.equal((await reportedDocument(dashboard))?.hint.location,locationId);
  });
  await t.test("only one process consumes a current proof, with exact privileges and generation",async()=>{
    const {consumeIngressProof}=await import("./review-publication-admission");
    const fresh=()=>wireRecord.parse({target:"GET https://estio.co/dearbuild",generation,routed:current,
      nonce:random().slice(0,32),issued:Date.now(),fields:hash("fields"),content:hash("")});
    const same=fresh();
    const results=await Promise.all(Array.from({length:8},()=>consumeIngressProof(same)));
    assert.equal(results.filter(Boolean).length,1);
    assert.equal(await consumeIngressProof({...fresh(),issued:Date.now()-20000}),false);
    assert.equal(await consumeIngressProof({...fresh(),issued:Date.now()+10000}),false);
    assert.equal(await consumeIngressProof({...fresh(),generation:random().slice(0,32)}),false);
    const count=()=>Number(run("SELECT count(*) FROM review_admission.ingress"));
    const before=count();
    run("INSERT INTO review_admission.ingress SELECT gen_random_uuid(),now()-interval '10 minutes' FROM generate_series(1,40)");
    assert.equal(await consumeIngressProof(fresh()),true);
    assert.equal(count(),before+9);
    assert.equal(await consumeIngressProof(fresh()),true);
    assert.equal(count(),before+2);
    assert.equal(await consumeIngressProof(same),false);
    run(`GRANT EXECUTE ON FUNCTION ${claim} TO PUBLIC`);
    assert.equal(await consumeIngressProof(fresh()),false);
    run(`REVOKE EXECUTE ON FUNCTION ${claim} FROM PUBLIC;
      GRANT SELECT(nonce) ON review_admission.ingress TO serving`);
    assert.equal(await consumeIngressProof(fresh()),false);
    run("REVOKE SELECT(nonce) ON review_admission.ingress FROM serving");
    assert.equal(count(),before+2);
    run(`REVOKE EXECUTE ON FUNCTION ${claim} FROM estio_review_app`);
    incoming("open","");
    assert.equal(await reportedDocument({path:"/dearbuild",searchParams:{}}),null);
    run(`GRANT EXECUTE ON FUNCTION ${claim} TO estio_review_app`);
  });
  await t.test("the Review login can lock the actual access path but cannot edit its authorization", async () => {
    const client = reviewDatabase();
    const hold = async (tx: Prisma.TransactionClient, byTeam: boolean, clerk = "clerk", location = locationId) => {
      const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT review_access.lock_authority('private-admin', ${clerk}, ${location}, ${byTeam}) AS locked`;
      return row.locked;
    };
    const tables = ['"User"', '"BuildProjectMember"', '"BuildOrigin"', '"BuildEdition"', '"Location"',
      '"UserLocationRole"', '"_LocationToUser"'];
    for (const table of tables) {
      assert.equal(run(`SELECT has_any_column_privilege('estio_review_app','${table}','INSERT,UPDATE')
        OR has_table_privilege('estio_review_app','${table}','DELETE,TRUNCATE,TRIGGER')`), "f");
    }
    await assert.rejects(client.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD'`, /permission denied/);
    await assert.rejects(client.$executeRaw`UPDATE "Location" SET "isPlatformMaster"=false`, /permission denied/);
    await assert.rejects(client.$queryRaw`SELECT phone FROM "User"`, /permission denied/);
    await assert.rejects(client.$queryRaw`SELECT "isPlatformMaster" FROM "Location"`, /permission denied/);
    await assert.rejects(client.$queryRaw`SELECT * FROM "BuildTalk"`, /permission denied/);
    assert.equal(await hold(client, true), false);
    assert.equal(await hold(client, false, "other"), false);
    assert.equal(await hold(client, false, "clerk", "foreign"), false);
    const check = (byTeam: boolean) => client.$transaction(async tx => {
      assert.equal(await hold(tx, byTeam), true);
      for (const table of tables.slice(0, byTeam ? 7 : 5)) {
        const where = table === '"Location"' ? " WHERE id='private-location'" : "";
        assert.throws(() => run(`SELECT 1 FROM ${table}${where} FOR UPDATE NOWAIT`), /could not obtain lock/);
      }
      if (!byTeam) assert.throws(() => run("SET lock_timeout='100ms'; " + team), /lock timeout/);
    });
    await check(false);
    run(team);
    assert.equal(await hold(client, false), false);
    await check(true);
    run('DELETE FROM "_LocationToUser"');
    assert.equal(await hold(client, true), false);
    assert.equal(await hold(client, false), false);
    run('DELETE FROM "UserLocationRole"');
    run('UPDATE "BuildProjectMember" SET "revokedAt"=now()');
    assert.equal(await hold(client, false), false);
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
  });
  await t.test("missing lock access or excess authority rolls back the launch", async () => {
    const attempt = () => post("begin", "library-v1:" + hash("library-v1:" + random()));
    const operation = "review_access.lock_authority(text,text,text,boolean)";
    const visible = async () => {
      incoming("open","");
      return !!await reportedDocument({path:"/dearbuild",searchParams:{}});
    };
    assert.equal(await visible(), true);
    const before = run('SELECT count(*) FROM "BuildReviewLaunch"');
    run(`REVOKE EXECUTE ON FUNCTION ${operation} FROM estio_review_app`);
    assert.equal((await attempt()).status, 403);
    assert.equal(await visible(), false);
    run(`GRANT EXECUTE ON FUNCTION ${operation} TO estio_review_app`);
    run('GRANT UPDATE ("role") ON "UserLocationRole" TO estio_review_app');
    assert.equal((await attempt()).status, 403);
    assert.equal(await visible(), false);
    run('REVOKE UPDATE ("role") ON "UserLocationRole" FROM estio_review_app');
    run(`GRANT EXECUTE ON FUNCTION ${operation} TO PUBLIC`);
    assert.equal((await attempt()).status, 403);
    assert.equal(await visible(), false);
    run(`REVOKE EXECUTE ON FUNCTION ${operation} FROM PUBLIC`);
    assert.equal(await visible(), true);
    assert.equal(run('SELECT count(*) FROM "BuildReviewLaunch"'), before);
  });
  await t.test("replacing membership while the final lock waits rolls back an otherwise valid launch", async () => {
    const before = run('SELECT count(*) FROM "BuildReviewLaunch"');
    const response = await blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE',
      () => post("begin", "library-v1:" + hash("library-v1:" + random())), async tx => {
        await tx.$executeRaw`UPDATE "BuildProjectMember" SET role=role WHERE "userId"='private-admin'`;
      });
    assert.equal(response.status, 403);
    assert.equal(run('SELECT count(*) FROM "BuildReviewLaunch"'), before);
  });
  const seed=random(), commitment=hash("library-v1:"+seed), start="library-v1:"+commitment;
  await t.test("wrong original, changed bytes and stale generation deny Begin",async()=>{
    for(const change of [{token:"fake"},{content:hash("different")},{stale:true},{original:"POST "+origin+page.path}]) {
      const response=await post("begin",start,change);
      assert.equal(response.status,403);
      assert.equal(response.body,null);
    }
  });
  await t.test("pilot owner access never grants a general writer or a reviewer exception",async()=>{
    const {adminProject,getAdminProject}=await import("./project-access");
    const {inReportedScope,reviewPageActor,reviewProject}=await import("./owner-review-access");
    const {handleReviewPost}=await import("./review-post");
    const flags=["DEARBUILD_OWNER_HISTORY_ENABLED","DEARBUILD_OWNER_LOOKUP_ONLY","DEARBUILD_OWNER_REPORTED_ENABLED"];
    const previous=flags.map(flag=>process.env[flag]);
    t.after(()=>flags.forEach((flag,i)=>{
      if (previous[i]===undefined) delete process.env[flag];
      else process.env[flag]=previous[i];
    }));
    process.env.DEARBUILD_OWNER_HISTORY_ENABLED="1";
    process.env.DEARBUILD_OWNER_LOOKUP_ONLY="1";
    assert.equal((await post("begin",start)).status,404);
    process.env.DEARBUILD_OWNER_REPORTED_ENABLED="1";
    assert.equal((await post("begin",start)).status,403);
    run(`UPDATE "BuildProjectMember" SET role='OWNER'`);
    const {req}=incoming("begin",start);
    assert.equal(await getAdminProject(req),null);
    assert.equal((await handleReviewPost(req,null)).status,404);
    await assert.rejects(reviewPageActor());
    const actor=await inReportedScope(req,async()=>{
      const scoped=await reviewPageActor();
      assert.ok(scoped);
      assert.throws(()=>adminProject(scoped,"write"));
      assert.throws(()=>reviewProject({...scoped},"write"));
      return scoped;
    });
    assert.throws(()=>reviewProject(actor,"write"));
    process.env.DEARBUILD_OWNER_HISTORY_ENABLED="0";
    assert.equal((await post("begin",start)).status,404);
    process.env.DEARBUILD_OWNER_HISTORY_ENABLED="1";
  });
  await t.test("direct visits require the exact verified owner document and cannot authorize API requests",async()=>{
    const {withOwnerLookup}=await import("./project-access");
    const direct={"sec-fetch-site":"none",referer:null,origin:null};
    const dashboard={path:"/dearbuild",searchParams:{}} as const;
    for(const extra of [{...direct,referer:origin+"/other"}, {...direct,"sec-fetch-site":"cross-site"},
        {...direct,"sec-fetch-mode":"same-origin"}]) {
      incoming("open","",{extra});
      assert.equal(await reportedDocument(dashboard),null);
    }
    incoming("open","",{extra:{...direct,origin}});
    await assert.rejects(reportedDocument(dashboard),/Operator required/);
    incoming("open","",{extra:direct,token:"invalid"});
    assert.equal(await reportedDocument(dashboard),null);
    const {req}=incoming("open","",{extra:direct});
    for(const path of ["/api/build","/api/build/owner-panels","/dearbuild?query=1"]) {
      await assert.rejects(withOwnerLookup(new Request(origin+path,{headers:req.headers}),"GET",async()=>true));
    }
    assert.equal((await reportedDocument(dashboard))?.hint.location,locationId);
    assert.equal(await reportedDocument(dashboard),null);
    assert.equal((await post("begin",start,{extra:{"sec-fetch-site":"none"}})).status,403);
  });
  await t.test("open, consume and submit through the application with identical retry and a closed gate",async()=>{
    assert.equal((await post("begin",start)).status,204);
    const form="reserved="+commitment+"\r\n";
    incoming("render",form,{content:hash("changed")});
    assert.equal(await reportedDocument(page),null);
    for (const [sent, received] of [["max-age=0","public"],["public","private, no-store"],
        ["no-cache","private, no-store"],["max-age=0","private"]]) {
      incoming("render",form,{extra:{"cache-control":sent}});
      ambient().set("cache-control",received);
      assert.equal(await reportedDocument(page),null);
    }
    incoming("render",form,{extra:{"cache-control":"max-age=0"}});
    ambient().set("cache-control","private, no-store");
    ambient().set("cookie","active_location_id=other-location");
    assert.equal(await reportedDocument(page),null);
    incoming("render",form,{extra:{"cache-control":"max-age=0"}});
    ambient().set("cache-control","private, no-store");
    const document=await reportedDocument(page);
    assert.ok(document?.renderId);
    assert.match(document.renderId,/^[0-9a-f]{32}$/);
    incoming("render",form);
    assert.equal(await reportedDocument(page),null);
    const collected=await post("collect",document.renderId+":"+seed);
    assert.equal(collected.status,200);
    const reference=await collected.text(), proof=random();
    const issued=await post("issue",body,{extra:{[proofHeader]:hash("dearbuild.review.document.v1:"+reference+":"+proof)}});
    assert.equal(issued.status,204);
    const selector=issued.headers.get(launchHeader)!;
    const fields={[launchHeader]:selector,[proofHeader]:proof};
    const cookie=(response:Response)=>selection+"; "+response.headers.get("set-cookie")!.split(";")[0];
    const session=await post("exchange",body,{extra:{...fields,"x-dearbuild-review-document":reference,cookie:cookie(issued)}});
    assert.equal(session.status,204);
    const sessionFields={...fields,cookie:cookie(session)};
    assert.equal((await post("check",body,{extra:sessionFields})).status,204);
    const eventId=randomUUID();
    const bytes=JSON.stringify({eventId,comment:"Private comment",selection:{kind:"page",routeTemplate:page.path,viewportClass:"wide"}});
    const save=()=>post("note",bytes,{extra:{...sessionFields,[reportHeader]:"library-save-v1:"+hash("library-save-v1:"+selector+":"+bytes)}});
    const receipt=await save();
    assert.equal(receipt.status,200);
    assert.deepEqual(await receipt.json(),await (await save()).json());
    assert.equal(run('SELECT "selectionSource" FROM "BuildReviewNote"'),"reviewer-reported");
    assert.equal((await post("end",body,{extra:sessionFields})).status,204);
    assert.equal((await save()).status,403);
    await close();
    assert.equal((await post("begin",start)).status,403);
  });
});
