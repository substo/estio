// Explicit, offline macOS acceptance. No user profile, real model or live project.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import test from "node:test";
import { z } from "zod";
import { administer, exchange, signingBytes } from "./connector";
import { independentDatabase } from "./isolated.test.fixture";
import { listenProjects } from "./listener";
import { previewProject, registerProject } from "./onboard";
import { startProjectQuestion } from "./first-question";
import { desktopConsole } from "./desktop";
import { projectConsole } from "./console";
import { directorySession } from "./host";
import { connectQuestionChannel, openQuestionConsole } from "./console-channel";
import { privateLedger } from "../../../lib/build/first-question-ledger.test.fixture";

test("an isolated Codex app server reads the current project rule and loses access on revocation", async t => {
  const bin = process.env.DEARBUILD_TEST_PG_BIN, cli = process.env.DEARBUILD_TEST_CODEX_BIN;
  assert.ok(bin && cli && cli.startsWith("/") && process.platform === "darwin" && process.env.NODE_ENV === "test");
  const { db, device: connector, dir, sql, token } = await independentDatabase(t, bin);
  const root = realpathSync(dir);
  const home = root + "/home", repo = root + "/repo", keys = root + "/device", socket = root + "/connector.sock";
  for (const path of [home, repo, keys]) mkdirSync(path, { mode: 0o700 });
  const listener = await listenProjects(connector, socket);
  t.after(() => listener.close());
  const env = { NODE_ENV: "test" as const, HOME: home, CODEX_HOME: home, PATH: "/usr/bin:/bin", TMPDIR: home };
  const git = (...args: string[]) => execFileSync("/usr/bin/git", args, {
    cwd: repo, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const repository = "github.com/example/independent";
  git("init");
  git("remote", "add", "origin", "https://" + repository + ".git");
  git("-c", "user.name=fixture", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "example");
  const revision = git("rev-parse", "HEAD");
  const brief = { name: "Independent", audience: "Editors", outcome: "Keep one import", success: "One source" };
  sql("-c", "INSERT INTO build_directory.account(id,label) VALUES ('alice','Alice')");
  const project = await registerProject(db, "alice", repo, previewProject(repo, { repository, revision, brief }));
  const feature = (await administer(db, project, "alice", { action: "feature", name: "Import",
    purpose: "Save a source", route: null, previous: null })).featureId!;
  const decision = { rule: "Reuse the source", reason: "Keep notes", source: "Owner interview" };
  await administer(db, project, "alice", { action: "decision", feature, version: 1, previous: 0, ...decision });
  const entry = ["--import", "tsx", "scripts/build/projects/device.ts"];
  const variables = { DEARBUILD_DEVICE_DIR: keys, DEARBUILD_DEVICE_SOCKET: socket,
    DEARBUILD_CONNECTOR_UID: String(process.getuid!()) };
  const publicKey = execFileSync(process.execPath, [...entry, "init"], {
    encoding: "utf8", env: { ...env, ...variables }, timeout: 5000,
  }).trim();
  const pair = { harness: "external" as const, publicKey, capabilities: ["read-context", "read-guidance"] as ("read-context" | "read-guidance")[] };
  const device = (await administer(db, project, "alice", { action: "pair", device: pair })).device!;
  const { generation } = await administer(db, project, "alice", { action: "policy", paused: false, dailyLimit: 40, retentionDays: 3, reviewedDevices: [device] });
  writeFileSync(keys + "/profile.json", JSON.stringify({ ...pair, version: 1, device, generation, project, repository }), { mode: 0o600 });

  const requests: string[] = [];
  let hold:Promise<void>|undefined;
  const answer = "Keep the original video and the editor’s notes. <b>Decision 3</b>";
  const simulator = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(part);
    if (req.method !== "POST" || req.url !== "/v1/responses") { res.writeHead(404).end(); return; }
    requests.push(Buffer.concat(chunks).toString("utf8"));
    if(hold) await hold;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const item={id:"msg_fixture",type:"message",role:"assistant",phase:"final_answer",
      status:"completed",content:[{type:"output_text",text:answer,annotations:[]}]};
    const response = { id: "resp_fixture", status: "completed", output: [item] };
    const events=[
      {type:"response.created",response:{id:response.id,status:"in_progress",output:[]}},
      {type:"response.output_item.added",output_index:0,item:{...item,status:"in_progress",content:[]}},
      {type:"response.output_text.delta",item_id:item.id,output_index:0,content_index:0,delta:answer},
      {type:"response.output_item.done",output_index:0,item},
      {type:"response.completed",response},
    ];
    res.end(events.map(event=>"event: "+event.type+"\ndata: "+JSON.stringify(event)+"\n\n").join(""));
  });
  simulator.listen(0, "127.0.0.1");
  await once(simulator, "listening");
  t.after(() => { simulator.closeAllConnections(); simulator.close(); });
  const address = simulator.address();
  assert.ok(address && typeof address !== "string");
  const endpoint = "127.0.0.1:" + address.port;
  // Only the disposable socket and this loopback simulator are reachable.
  writeFileSync(home + "/config.toml", [
    'model_provider = "fixture"', 'model = "local-test"',
    '[model_providers.fixture]', 'name = "Fixture"', 'wire_api = "responses"',
    'base_url = "http://' + endpoint + '/v1"', 'request_max_retries = 0', 'stream_max_retries = 0',
    "[analytics]", "enabled = false", "[mcp_servers.dearbuild]",
    "command = " + JSON.stringify(process.execPath), "args = " + JSON.stringify([...entry, "mcp"]),
    "cwd = " + JSON.stringify(process.cwd()), "[mcp_servers.dearbuild.env]",
    ...Object.entries(variables).map(([key, value]) => key + " = " + JSON.stringify(value)),
  ].join("\n"), { mode: 0o600 });
  const policy = '(version 1)(allow default)(deny network*)(allow network-outbound (remote unix-socket (path "' + socket +
    '")) (remote tcp "localhost:' + address.port + '"))';
  const child = spawn("/usr/bin/sandbox-exec", ["-p", policy, realpathSync(cli), "app-server"], {
    env, cwd: repo, stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method: string, params: object) {
    const expected = ++id;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: expected, method, params }) + "\n");
    for (;;) {
      const row = await lines.next();
      if (row.done) throw Error("No response for " + method);
      const message = JSON.parse(row.value);
      if (message.id === undefined) continue;
      assert.equal(message.id, expected);
      assert.ok(!message.error, method + " failed " + message.error?.code);
      return message.result as unknown;
    }
  }
  const timer = setTimeout(() => child.kill(), 90000);
  try {
    await rpc("initialize", { clientInfo: { name: "dearbuild_offline", version: "1" }, capabilities: { experimentalApi: true } });
    child.stdin.write('{"jsonrpc":"2.0","method":"initialized"}\n');
    async function openThread() {
      const start = await rpc("thread/start", { cwd: repo, ephemeral: true, sandbox: "read-only" });
      return z.object({ thread: z.object({ id: z.string() }) }).parse(start).thread.id;
    }
    const threadId = await openThread();
    const listed = await rpc("mcpServerStatus/list", { threadId, serverName: "dearbuild" });
    const catalog = z.object({ data: z.array(z.object({ tools: z.record(z.unknown()) })).length(1) }).parse(listed);
    assert.deepEqual(Object.keys(catalog.data[0].tools).sort(), ["dearbuild_read_context", "dearbuild_read_guidance"]);
    const call = (tool: string, args: object, id = threadId) =>
      rpc("mcpServer/tool/call", { server: "dearbuild", threadId: id, tool, arguments: args });
    const read = z.object({ structuredContent: z.record(z.unknown()) });
    const context = read.parse(await call("dearbuild_read_context", { event: randomUUID() })).structuredContent;
    assert.deepEqual(context.brief, brief);
    assert.equal(context.revision, revision);
    const selected = z.array(z.object({ id: z.string(), version: z.number() })).length(1).parse(context.features)[0];
    assert.equal(selected.id, feature);
    const args = { event: randomUUID(), feature: selected.id, version: selected.version };
    const first = await call("dearbuild_read_guidance", args);
    assert.deepEqual(read.parse(first).structuredContent.guidance, { feature, version: 1, number: 1, status: "current", decision });
    assert.deepEqual(await call("dearbuild_read_guidance", args), first);
    const corrected = { ...decision, rule: "Reuse the source and preserve all human notes", source: "Owner correction" };
    await administer(db, project, "alice", { action: "decision", feature, version: 1, previous: 1, ...corrected });
    const refused = z.object({ isError: z.literal(true) });
    refused.parse(await call("dearbuild_read_guidance", args));
    const second = await openThread();
    assert.notEqual(second, threadId);
    const fresh = read.parse(await call("dearbuild_read_context", { event: randomUUID() }, second)).structuredContent;
    assert.deepEqual(fresh.features, context.features);
    const refreshed = { ...args, event: randomUUID() };
    const next = await call("dearbuild_read_guidance", refreshed, second);
    assert.deepEqual(read.parse(next).structuredContent.guidance, { feature, version: 1, number: 2, status: "current", decision: corrected });
    const input = {
      checkout: { project, repository, revision, harness: "external" as const }, feature, version: 1,
      question: "What happens if I import the same video twice?", model: "local-test", provider: "fixture",
    };
    const {ledger, generation: ledgerGeneration, directory:ledgerDirectory} = privateLedger(t);
    const authorization = () => ({approval:randomUUID(),reservation:randomUUID(),root:repo,
      generation:ledgerGeneration, input:structuredClone(input), expires:Date.now()+60000});
    let active = authorization();
    const methods: string[] = [];
    const host = { root: repo, rpc: async (method: string, params: object) => {
      methods.push(method);
      return rpc(method, params);
    }, current: () => active, ledger, revoked:new AbortController().signal };
    const newest = { ...corrected, rule: "Keep one video and retain the editor's notes", source: "Owner clarification" };
    const racing = await startProjectQuestion({ ...host, rpc: async (method, params) => {
      const result = await host.rpc(method, params);
      if (method === "thread/read") {
        await administer(db, project, "alice", { action: "decision", feature, version: 1, previous: 2, ...newest });
      }
      return result;
    }}, input);
    assert.deepEqual(racing, { status: "withheld" });
    assert.equal(methods.filter(m => m === "mcpServer/tool/call").length, 2);
    assert.equal(requests.length, 0);
    active = authorization();
    const started = await startProjectQuestion(host, input);
    assert.equal(started.status, "started", methods.join(","));
    assert.ok(started.threadId !== threadId && started.threadId !== second);
    assert.equal(started.number, 3);
    for (let i=0; i<100 && !requests.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(requests.length, 1);
    const payload = JSON.parse(requests[0]);
    const messages = payload.input.filter((m:{role:string}) => m.role==="user");
    const text = messages.at(-1).content.at(-1).text;
    assert.ok(text.endsWith("\n\n" + input.question));
    assert.deepEqual(JSON.parse(text.split("\n")[2]), { feature, version: 1, number: 3, ...newest });
    assert.ok(!text.includes(project) && !text.includes(publicKey) && !text.includes(decision.source) &&
      !text.includes(corrected.rule) && !text.includes(device) && !text.includes(generation));
    sql("-c",`INSERT INTO build_directory.source(account,repository,checkout,revision)
      VALUES ('alice','${repository}','${repo}','${revision}')`);
    const serverHome=root+"/console";
    mkdirSync(serverHome,{mode:0o700});
    copyFileSync(home+"/config.toml",serverHome+"/config.toml");
    const path=serverHome+"/codex.sock";
    const server=spawn("/usr/bin/sandbox-exec",["-p",policy+'(allow network-bind network-inbound (local unix-socket))',
      realpathSync(cli),"app-server","--listen","unix://"+path],{
      cwd:repo,env:{...env,HOME:serverHome,CODEX_HOME:serverHome,TMPDIR:serverHome},stdio:"ignore",
    });
    const ended=once(server,"close");
    t.after(async()=>{server.kill();await ended;});
    for(let i=0;i<100 && !existsSync(path) && server.exitCode===null;i++) await new Promise(r=>setTimeout(r,50));
    assert.ok(existsSync(path));
    const file=root+"/questions.json";
    writeFileSync(file,JSON.stringify({
      user:"alice",project,root:repo,device,provider:input.provider,model:input.model,
      generation:ledgerGeneration,ledgerDirectory,socket:path,socketUid:process.getuid!(),
    }),{mode:0o600});
    chmodSync(file,0o644);
    await assert.rejects(connectQuestionChannel(file));
    chmodSync(file,0o600);
    const {channel,close}=await connectQuestionChannel(file);
    t.after(close);
    // Only the separate reporting device can submit work. The question
    // device must remain read-only throughout the owner journey.
    const reporter=generateKeyPairSync("ed25519");
    const capabilities=["read-guidance","register-work","receive-event","report-evidence"] as const;
    const writer=(await administer(db,project,"alice",{action:"pair",device:{
      harness:"t3",capabilities:[...capabilities],publicKey:reporter.publicKey.export({format:"der",type:"spki"}).toString("base64"),
    }})).device!;
    let negotiation:string|null=null;
    async function record(body:object) {
      const message={version:1,project,repository,device:writer,harness:"t3",generation,negotiation,
        event:randomUUID(),issued:Date.now(),body};
      await exchange(connector,{message,signature:sign(null,signingBytes(message),reporter.privateKey).toString("base64url")});
      return message.event;
    }
    negotiation=await record({operation:"negotiate",capabilities});
    const basis={feature,version:1,number:3,receipt:await record({operation:"read-guidance",feature,version:1})};
    const work=await record({operation:"register-work",thread:"private-thread",outcome:"Check duplicate imports",basis});
    await record({operation:"receive-event",work,feedback:"Owner confidential comment"});
    await record({operation:"report-evidence",work,commit:"b".repeat(40),check:"Wrong commit details",passed:true});
    await record({operation:"register-work",thread:"unlinked",outcome:"Unrelated private work"});
    const desktop=await desktopConsole(db,token("alice"),{channel,headless:true,width:390});
    t.after(()=>desktop.close());
    const page=desktop.page;
    page.setDefaultTimeout(10000);
    await page.getByRole("button",{name:"Independent · OWNER"}).click();
    await page.getByRole("link",{name:/^Import ·/}).click();
    const disclosure=page.getByText("Ask Codex about this decision",{exact:true});
    const history=page.getByText("Recent Codex questions",{exact:true});
    await disclosure.press("Enter");
    assert.equal(await history.count(),0);
    const field=page.getByLabel("Your question",{exact:true});
    const send=page.getByRole("button",{name:"Send question"});
    assert.ok(await send.isDisabled());
    const ownerQuestion="What will happen to my notes?\nPlease use the current rule.";
    await field.fill(ownerQuestion);
    assert.match(await page.locator("body").innerText(),/local-test via fixture/);
    assert.equal(requests.length,1);
    await send.press("Enter");
    const result=page.getByRole("region",{name:"Codex response"});
    await result.waitFor();
    assert.ok((await result.textContent())?.includes(answer));
    assert.ok((await result.textContent())?.includes(ownerQuestion));
    assert.match(await result.innerText(),/Based on decision 3 · Owner clarification/);
    assert.equal(await result.locator("b").count(),0);
    assert.ok(await result.evaluate(node=>document.activeElement===node));
    await history.press("Enter");
    const firstReceipt=page.getByRole("list",{name:"Question receipts"});
    assert.match(await firstReceipt.innerText(),/Decision 3 · Feature revision 1/);
    assert.match(await firstReceipt.innerText(),/Codex completed the answer/);
    assert.equal(await firstReceipt.getByRole("listitem").count(),1);
    await history.press("Enter");
    assert.equal(requests.length,2);
    const sent=JSON.parse(requests[1]).input.filter((m:{role:string})=>m.role==="user").at(-1).content.at(-1).text;
    assert.ok(sent.endsWith("\n\n"+ownerQuestion));
    assert.deepEqual(JSON.parse(sent.split("\n")[2]),{feature,version:1,number:3,...newest});
    assert.ok(!sent.includes(brief.outcome) && !sent.includes("Check duplicate imports"));
    await result.getByRole("button",{name:"Ask another question"}).click();
    await disclosure.press("Enter");
    const preview=page.getByText("Preview goal and related work",{exact:true});
    const include=page.getByRole("checkbox",{name:"Include this context in my question"});
    await preview.press("Enter");
    assert.ok(!await include.isChecked());
    const section=preview.locator("..");
    assert.match(await section.innerText(),/Latest check covers another commit/);
    assert.ok(!(await section.innerText()).includes("Wrong commit details"));
    await include.press("Space");
    await field.fill("Do not send this after a new check.");
    await record({operation:"report-evidence",work,commit:revision,check:"Original notes retained",passed:false});
    await send.click();
    assert.match(await page.getByRole("alert").innerText(),/question was not sent.*review the current details/i);
    assert.equal(requests.length,2);
    assert.equal(await field.inputValue(),"Do not send this after a new check.");
    assert.ok(await page.getByRole("alert").evaluate(node=>document.activeElement===node));
    await preview.press("Enter");
    assert.ok(!await include.isChecked());
    assert.match(await section.innerText(),/Reported failure · Original notes retained/);
    assert.ok(!(await section.innerText()).includes("Owner confidential comment"));
    await include.press("Space");
    await field.fill("What should we check next?");
    await send.press("Enter");
    await result.getByText("Goal and work sent with this question",{exact:true}).press("Enter");
    assert.match(await result.innerText(),/Reported failure · Original notes retained/);
    assert.equal(requests.length,3);
    const extended=JSON.parse(requests[2]).input.filter((m:{role:string})=>m.role==="user").at(-1).content.at(-1).text;
    assert.deepEqual(JSON.parse(extended.split("\n")[5]),{
      name:"Import",purpose:"Save a source",outcome:brief.outcome,success:brief.success,partial:false,
      registrations:[{outcome:"Check duplicate imports",latestCheck:{status:"reported-failure",check:"Original notes retained"}}],
    });
    for(const value of ["Owner confidential comment","private-thread","Unrelated private work","Wrong commit details",work,writer])
      assert.ok(!extended.includes(value));
    assert.ok(extended.endsWith("\n\nWhat should we check next?"));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.setViewportSize({width:1360,height:940});
    await result.getByRole("button",{name:"Ask another question"}).click();
    await disclosure.click();
    await field.fill("Do not send this after a correction.");
    await administer(db,project,"alice",{action:"decision",feature,version:1,previous:3,...decision});
    await send.click();
    await page.getByRole("alert").waitFor();
    assert.equal(requests.length,3);
    assert.ok(!(await page.locator("body").innerText()).includes(answer));
    await page.getByRole("button",{name:"All projects"}).click();
    await page.getByRole("button",{name:"Independent · OWNER"}).click();
    await page.getByRole("link",{name:/^Import ·/}).click();
    await disclosure.click();
    await preview.click();
    assert.match(await section.innerText(),/No recent work found/);
    assert.ok(!await include.isChecked());
    await field.fill("Withhold the answer after revocation.");
    let release!:()=>void;
    hold=new Promise<void>(resolve=>{release=resolve;});
    try {
      await send.click();
      for(let i=0;i<200 && requests.length<4;i++) await new Promise(resolve=>setTimeout(resolve,50));
      assert.equal(requests.length,4);
      await administer(db, project, "alice", { action: "revoke", id: device });
    } finally {release();}
    await page.getByRole("alert").waitFor();
    assert.ok(!(await page.locator("body").innerText()).includes(answer));
    await desktop.close();
    close();
    server.kill();
    await ended;
    const restart=await openQuestionConsole(file);
    t.after(restart.close);
    assert.equal(restart.channel,undefined);
    const offline=await desktopConsole(db,token("alice"),{history:restart.history,headless:true,width:1360});
    t.after(()=>offline.close());
    const reopened=offline.page;
    reopened.setDefaultTimeout(10000);
    await reopened.getByRole("button",{name:"Independent · OWNER"}).click();
    await reopened.getByRole("link",{name:/^Import ·/}).click();
    await reopened.getByText("Recent Codex questions",{exact:true}).press("Space");
    const receipts=reopened.getByRole("list",{name:"Question receipts"}).getByRole("listitem");
    assert.equal(await receipts.count(),3);
    assert.match(await receipts.nth(1).innerText(),/Goal and work included/);
    assert.doesNotMatch(await receipts.last().innerText(),/Goal and work included/);
    assert.match(await receipts.first().innerText(),/Decision 4 · Feature revision 1/);
    assert.match(await receipts.last().innerText(),/Decision 3 · Feature revision 1/);
    assert.equal(await reopened.getByText("Ask Codex about this decision",{exact:true}).count(),0);
    const body=await reopened.locator("body").innerText();
    assert.ok(!body.includes(answer) && !body.includes("Withhold the answer") && !body.includes("What will happen"));
    await offline.close();
    sql("-c","INSERT INTO build_directory.account(id,label) VALUES ('bob','Bob')");
    await administer(db,project,"alice",{action:"reviewer",subject:"bob",enabled:true});
    const reviewer=await projectConsole(db,directorySession(db,token("bob")),undefined,restart.history);
    const shared=await reviewer({action:"open",project,feature});
    assert.ok(shared.kind==="detail" && shared.detail.target && shared.detail.controls===null);
    assert.ok(!JSON.stringify(shared).includes("local-test"));
    await administer(db,project,"alice",{action:"reviewer",subject:"bob",enabled:false});
    await assert.rejects(reviewer({action:"open",project,feature}));
    const missing=await projectConsole(db,directorySession(db,token("alice")),undefined,{
      ...restart.history,receipts:{...restart.history.receipts,history:()=>{throw Error("Unavailable");}},
    });
    const visible=await missing({action:"open",project,feature});
    assert.ok(visible.kind==="detail" && visible.detail.target && visible.detail.controls?.receipts===null);
    assert.ok(!("invitation" in visible));
    active = authorization();
    assert.deepEqual(await startProjectQuestion(host, input), {status:"withheld"});
    assert.equal(methods.filter(m => m==="turn/start").length, 1);
    assert.equal(requests.length, 4);
    for (const [id, event] of [[second, refreshed.event], [threadId, randomUUID()]]) {
      const denied = await call("dearbuild_read_guidance", { ...args, event }, id);
      refused.parse(denied);
      assert.ok(!JSON.stringify(denied).includes(decision.rule));
    }
    const count = (where: string) => sql("-Atc", "SELECT count(*) FROM build_connection.entry WHERE " + where).toString().trim();
    assert.equal(count("operation='read-guidance' AND device='"+device+"'"), "7");
    assert.equal(count("operation='read-context' AND device='"+device+"'"), "3");
    assert.equal(count("operation NOT IN ('negotiate','read-context','read-guidance') AND device<>'"+writer+"'"), "0");
    assert.equal(count("operation='register-work'"),"2");
  } finally {
    child.stdin.end();
    child.kill();
    await closed;
    clearTimeout(timer);
  }
});
