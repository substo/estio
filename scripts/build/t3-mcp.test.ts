import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { build } from "esbuild";
import { promisify } from "node:util";
import { taskRepo } from "./chat-task-repo.test.fixture";
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync, chmodSync, existsSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { workerStorage, privateDirectory, readPrivateJson, writePrivateJson } from "../../lib/build/worker-storage";
import { connectT3, openT3 } from "./t3-mcp";

const scope = "orchestration:read orchestration:operate";
const sampleToken = "fixture-token";
const responseVersion = "2025-11-25";

function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
}

async function body(req: IncomingMessage) {
  const buffers: Buffer[] = [];
  for await (const chunk of req) buffers.push(chunk);
  return Buffer.concat(buffers).toString();
}

async function fixture(t: TestContext, handle: (req: IncomingMessage, res: ServerResponse) => unknown | Promise<unknown>) {
  const home = mkdtempSync(path.join(realpathSync(tmpdir()), "build-t3-mcp-"));
  const runtime = path.join(home, ".t3", "userdata", "server-runtime.json");
  const directory = path.join(home, "ask-ai");
  const credential = path.join(directory, "t3-mcp-oauth.json");
  privateDirectory(path.dirname(runtime));
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  const savedHome = process.env.HOME;
  process.env.HOME = home;
  const errors: unknown[] = [];
  const server = createServer((req, res) => {
    void Promise.resolve().then(() => handle(req, res)).catch(error => {
      errors.push(error);
      res.destroy();
    });
  });
  t.after(() => {
    server.close();
    server.closeAllConnections();
    Object.defineProperty(process, "platform", platform);
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    rmSync(home, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  writePrivateJson(runtime, { origin }, "create");
  return { origin, runtime, directory, credential };
}

function connectFlag(t: TestContext) {
  const argv = process.argv;
  process.argv = [...argv, "--connect"];
  t.after(() => { process.argv = argv; });
}

function mockBrowser(t: TestContext, consent: (url: URL) => Promise<void>) {
  t.mock.method(childProcess, "execFile", (command: string, args: string[], _options: object,
    callback: (error?: Error | null) => void) => {
    assert.equal(command, "/usr/bin/open");
    assert.equal(args.length, 1);
    void consent(new URL(args[0])).then(() => callback(null), error => {
      t.diagnostic(String(error));
      callback(new Error("Fixture browser failed."));
    });
  });
}

function discovery(req: IncomingMessage, res: ServerResponse, origin: string, tokenEndpoint = origin + "/token") {
  if (req.url === "/.well-known/oauth-protected-resource/mcp") {
    json(res, { resource: origin + "/mcp", authorization_servers: [origin], scopes_supported: scope.split(" "),
      bearer_methods_supported: ["header"] });
    return true;
  }
  if (req.url === "/.well-known/oauth-authorization-server") {
    json(res, {
      issuer: origin, registration_endpoint: origin + "/register", authorization_endpoint: origin + "/authorize",
      token_endpoint: tokenEndpoint, scopes_supported: scope.split(" "), code_challenge_methods_supported: ["S256"],
      response_types_supported: ["code"], grant_types_supported: ["authorization_code"], token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
    });
    return true;
  }
  return false;
}

test("explicit consent registers a public client and binds a private credential to the loopback origin", async t => {
  let redirect = "";
  let challenge = "";
  let registered = 0;
  let exchanged = 0;
  const { directory, origin, credential } = await fixture(t, async (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    if (discovery(req, res, origin)) return;
    if (req.url === "/register") {
      registered++;
      assert.equal(req.method, "POST");
      const data = JSON.parse(await body(req));
      assert.equal(data.token_endpoint_auth_method, "none");
      assert.deepEqual(data.grant_types, ["authorization_code"]);
      assert.deepEqual(data.response_types, ["code"]);
      assert.equal(data.scope, scope);
      [redirect] = data.redirect_uris;
      assert.match(redirect, /^http:\/\/127\.0\.0\.1:[0-9]+\/oauth\/callback$/);
      json(res, { client_id: "fixture-client" }, 201);
      return;
    }
    assert.equal(req.url, "/token");
    exchanged++;
    assert.equal(req.method, "POST");
    const grant = new URLSearchParams(await body(req));
    assert.deepEqual(Object.fromEntries(grant), {
      grant_type: "authorization_code", client_id: "fixture-client", code: "fixture-code",
      redirect_uri: redirect, code_verifier: grant.get("code_verifier"), resource: origin + "/mcp",
    });
    assert.match(grant.get("code_verifier") ?? "", /^[A-Za-z0-9_-]{43,128}$/);
    assert.equal(createHash("sha256").update(grant.get("code_verifier")!).digest("base64url"), challenge);
    json(res, { access_token: sampleToken, token_type: "Bearer", expires_in: 600, scope: "orchestration:operate orchestration:read" });
  });

  await assert.rejects(connectT3(directory), /explicit --connect/);
  await assert.rejects(openT3(directory), /--connect/);
  assert.equal(registered, 0);
  assert.equal(exchanged, 0);
  assert.equal(existsSync(directory), false);

  connectFlag(t);
  mockBrowser(t, async url => {
    assert.equal(url.origin + url.pathname, origin + "/authorize");
    assert.equal(url.searchParams.get("scope"), scope);
    assert.equal(url.searchParams.get("resource"), origin + "/mcp");
    assert.equal(url.searchParams.get("client_id"), "fixture-client");
    assert.equal(url.searchParams.get("redirect_uri"), redirect);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("prompt"), "consent");
    challenge = url.searchParams.get("code_challenge")!;
    const state = url.searchParams.get("state")!;
    assert.match(state, /^[A-Za-z0-9_-]{43,}$/);
    assert.notEqual(state, challenge);
    const callback = new URL(redirect);
    callback.search = new URLSearchParams({ state: "wrong", code: "fixture-code", iss: origin }).toString();
    assert.equal((await fetch(callback)).status, 400);
    callback.searchParams.set("state", state);
    callback.searchParams.set("iss", "http://127.0.0.1:1");
    assert.equal((await fetch(callback)).status, 400);
    callback.searchParams.set("iss", origin);
    const reply = await fetch(callback);
    assert.equal(reply.status, 200);
    const html = await reply.text();
    assert.match(html, /history.replaceState/);
    assert.ok(!html.includes("fixture-code") && !html.includes(state));
    assert.match(reply.headers.get("content-security-policy")!, /default-src 'none'/);
  });
  await connectT3(directory);
  assert.equal(registered, 1);
  assert.equal(exchanged, 1);
  const saved = readPrivateJson(credential);
  assert.deepEqual(saved, { version: 1, origin, scope, accessToken: sampleToken, expiresAt: saved.expiresAt });
  assert.ok(saved.expiresAt > Date.now() + 590_000);
  assert.equal(statSync(directory).mode & 0o777, 0o700);
  assert.equal(statSync(credential).mode & 0o777, 0o600);
});

test("Full access needs explicit local consent, exact scopes and the same project", async t => {
  const full = "source-control:write " + scope + " settings:write";
  let granted:string|undefined=full;
  let explicit=true;
  const { directory, origin, credential } = await fixture(t, async (req,res)=>{
    if (discovery(req,res,origin)) return;
    if(req.url==="/register") {
      const registration=JSON.parse(await body(req));
      assert.equal(registration.client_name.includes("Full access"),explicit);
      assert.equal(registration.scope,scope);
      return json(res,{client_id:"full-fixture"},201);
    }
    assert.equal(req.url,"/token");
    json(res,{access_token:sampleToken,token_type:"Bearer",expires_in:600,scope:granted});
  });
  connectFlag(t);
  saveCredential(directory,credential,origin);
  const old=readPrivateJson(credential);
  await assert.rejects(connectT3(directory,"pilot"),/--full-access/);
  process.argv.push("--full-access");
  mockBrowser(t,async url=>{
    const callback=new URL(url.searchParams.get("redirect_uri")!);
    callback.search=new URLSearchParams({state:url.searchParams.get("state")!,code:"fixture",iss:origin}).toString();
    assert.equal((await fetch(callback)).status,200);
  });
  await connectT3(directory,"pilot");
  const file=path.join(directory,"t3-mcp-full-access.json");
  const saved=readPrivateJson(file);
  assert.equal(saved.projectId,"pilot");
  assert.equal(saved.version,2);
  assert.equal(statSync(file).mode & 0o777,0o600);
  assert.deepEqual(saved.scope.split(" ").sort(),full.split(" ").sort());
  await assert.rejects(openT3(directory,"other"),/does not match/);
  for (granted of [undefined,scope,full+" settings:write",full+" filesystem:read",scope+" settings:write"]) {
    await assert.rejects(connectT3(directory,"pilot"),/did not confirm Full access/);
    assert.deepEqual(readPrivateJson(file),saved);
  }
  explicit=false;
  granted=full;
  await assert.rejects(connectT3(directory),/Choose Supervised/);
  assert.deepEqual(readPrivateJson(credential),old);
});

for (const [error, message] of [
  ["access_denied", "T3 Code denied access."],
  ["server_error", "T3 Code could not complete authorization."],
]) test(`OAuth ${error} preserves the credential and prevents code exchange`, async t => {
  connectFlag(t);
  const { origin, directory, credential } = await fixture(t, (req, res) => {
    if (discovery(req, res, origin)) return;
    assert.equal(req.url, "/register");
    json(res, { client_id: "fixture-client" });
  });
  privateDirectory(directory);
  const prior = { previous: "fixture" };
  writePrivateJson(credential, prior, "create");
  mockBrowser(t, async url => {
    const callback = new URL(url.searchParams.get("redirect_uri")!);
    callback.search = new URLSearchParams({
      state: url.searchParams.get("state")!, error, error_description: "fixture-private-value", iss: origin,
    }).toString();
    assert.equal((await fetch(callback)).status, 200);
  });
  await assert.rejects(connectT3(directory), { message });
  assert.deepEqual(readPrivateJson(credential), prior);
});

test("rejects foreign OAuth endpoints and redirects without opening the browser", async t => {
  connectFlag(t);
  let discoveryRedirect = false;
  const { origin, directory } = await fixture(t, (req, res) => {
    if (discoveryRedirect && req.url === "/.well-known/oauth-authorization-server") {
      res.writeHead(307, { Location: origin + "/redirect-target" }).end();
      return;
    }
    assert.ok(discovery(req, res, origin, "http://127.0.0.1:1/token"));
  });
  const browser = t.mock.method(childProcess, "execFile", () => assert.fail("Browser started."));
  await assert.rejects(connectT3(directory), /invalid OAuth endpoint/);
  discoveryRedirect = true;
  await assert.rejects(connectT3(directory), /issuer discovery failed/);
  assert.equal(browser.mock.callCount(), 0);
});

function saveCredential(directory: string, credential: string, origin: string, expiresAt = Date.now() + 60_000) {
  privateDirectory(directory);
  writePrivateJson(credential, { version: 1, origin, scope, accessToken: sampleToken, expiresAt }, "replace");
}

test("MCP initializes, returns structured JSON or SSE results, and closes the session", async t => {
  const calls: unknown[] = [];
  let interruptSchema = true;
  let deletes = 0;
  let authStatus = 200;
  const { origin, directory, credential } = await fixture(t, async (req, res) => {
    assert.equal(req.url, "/mcp");
    assert.equal(req.headers.authorization, `Bearer ${sampleToken}`);
    if (req.method === "GET") {
      res.writeHead(405).end();
      return;
    }
    if (req.method === "DELETE") {
      assert.equal(req.headers["mcp-session-id"], "fixture-session");
      deletes++;
      res.writeHead(204).end();
      return;
    }
    assert.equal(req.method, "POST");
    assert.equal(req.headers.accept, "application/json, text/event-stream");
    const message = JSON.parse(await body(req));
    const reply = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize") {
      assert.equal(req.headers["mcp-session-id"], undefined);
      res.setHeader("Mcp-Session-Id", "fixture-session");
      json(res, reply({ protocolVersion: responseVersion, serverInfo: { name: "fixture", version: "1" }, capabilities: { tools: {} } }));
      return;
    }
    assert.equal(req.headers["mcp-session-id"], "fixture-session");
    assert.equal(req.headers["mcp-protocol-version"], responseVersion);
    if (message.method === "notifications/initialized") {
      res.writeHead(202).end();
      return;
    }
    if (message.method==="tools/list") {
      const field={type:"string"};
      json(res,reply({tools:[{name:"t3_thread_interrupt",inputSchema:{type:"object",properties:{
        threadId:field,clientRequestId:field,...(interruptSchema ? {runId:field} : {})
      }}},{name:"t3_thread_organize",inputSchema:{type:"object",properties:{
        threadId:field,action:{type:"string",enum:interruptSchema?["settle","unsettle","archive"]:["archive"]}
      }}}]}));
      return;
    }
    assert.equal(message.method, "tools/call");
    calls.push(message.params);
    if(message.params.name==="t3_thread_organize") {
      json(res,reply({content:[]}));
      return;
    }
    if(message.params.name==="t3_thread_interrupt") {
      json(res,reply({content:[],structuredContent:{threadId:"private",runId:"current",status:"interrupt_requested"}}));
      return;
    }
    if (authStatus === 401) {
      res.writeHead(401).end("fixture-private-value");
      return;
    }
    if (authStatus === 307) {
      res.writeHead(307, { Location: origin + "/redirect-target" }).end();
      return;
    }
    if (authStatus === 408) return;
    const result = { content: [{ type: "text", text: "fixture-private-value" }], structuredContent: { received: message.params.name } };
    if (message.params.name === "t3_thread_wait") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": heartbeat\r\n\r\n");
      res.end(`event: message\r\ndata: ${JSON.stringify(reply(result))}\r\n\r\n`);
    } else if (message.params.name === "t3_thread_send") {
      json(res, reply({ ...result, isError: true }));
    } else if (message.params.name === "t3_thread_read") {
      json(res, reply({ content: result.content }));
    } else {
      json(res, reply(result));
    }
  });
  saveCredential(directory, credential, origin);
  const mcp = await openT3(directory);
  t.after(() => mcp.close());
  await assert.rejects(mcp.call("t3_thread_organize", {}), /allowlist/);
  const launch={runtimeMode:"full-access",projectId:"pilot",interactionMode:"default",workspaceStrategy:{type:"worktree"}};
  await assert.rejects(mcp.call("t3_thread_launch",launch),/authorized project/);
  assert.deepEqual(calls, []);
  writePrivateJson(path.join(directory,"t3-mcp-full-access.json"),{
    version:2,projectId:"pilot",origin,scope:scope+" settings:write source-control:write",
    accessToken:sampleToken,expiresAt:Date.now()+60_000
  },"create");
  const authorized=await openT3(directory,"pilot");
  t.after(()=>authorized.close());
  for(const change of [{projectId:"other"},{interactionMode:"plan"},{workspaceStrategy:{type:"existing_worktree"}}])
    await assert.rejects(authorized.call("t3_thread_launch",{...launch,...change}),/authorized project/);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await authorized.call("t3_thread_launch",launch),{received:"t3_thread_launch"});
  const allowed = ["t3_project_list", "t3_thread_list", "t3_thread_launch", "t3_thread_wait", "t3_thread_configure", "orchestrator_capabilities"];
  for (const name of allowed) {
    assert.deepEqual(await mcp.call(name, { sample: true }), { received: name });
    assert.deepEqual(calls.at(-1), { name, arguments: { sample: true } });
  }
  await assert.rejects(mcp.call("t3_thread_send", {}), /successful structured result/);
  await assert.rejects(mcp.call("t3_thread_read", {}), /successful structured result/);
  await assert.rejects(mcp.call("t3_thread_interrupt",{}),/allowlist/);
  const interrupt=await mcp.interruptCapability();
  assert.ok(interrupt);
  await assert.rejects(interrupt("private","","turn"),/Invalid stop/);
  await interrupt("private","current","turn");
  assert.deepEqual(calls.at(-1),{name:"t3_thread_interrupt",arguments:{
    threadId:"private",runId:"current",clientRequestId:"dearbuild-stop-turn"}});
  await assert.rejects(interrupt("private","wrong","turn2"),/matching stop receipt/);
  await assert.rejects(mcp.call("t3_thread_organize",{action:"archive"}),/allowlist/);
  const settle=await mcp.settleCapability();
  assert.ok(settle);
  await assert.rejects(settle(""),/Invalid T3 settlement/);
  await settle("private");
  assert.deepEqual(calls.at(-1),{name:"t3_thread_organize",arguments:{action:"settle",threadId:"private"}});
  assert.ok(settle.reopen);
  await assert.rejects(settle.reopen(""),/Invalid T3 settlement/);
  await settle.reopen("private");
  assert.deepEqual(calls.at(-1),{name:"t3_thread_organize",arguments:{action:"unsettle",threadId:"private"}});
  interruptSchema=false;
  assert.equal(await mcp.settleCapability(),undefined);
  assert.equal(await mcp.interruptCapability(),undefined);
  authStatus = 401;
  await assert.rejects(mcp.call("t3_thread_list", {}), { message: "T3 Code rejected the local credential. Run Ask AI with --connect to grant local T3 Code access." });
  authStatus = 307;
  await assert.rejects(mcp.call("t3_thread_list", {}), /failed during t3_thread_list/);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (milliseconds: number) => timeout(milliseconds === 55_000 ? 50 : milliseconds));
  authStatus = 408;
  await assert.rejects(mcp.call("t3_thread_wait", {}), /timed out during t3_thread_wait/);
  assert.equal(calls.length, allowed.length + 10);
  await Promise.all([mcp.close(), mcp.close(), authorized.close()]);
  assert.equal(deletes, 2);
  await assert.rejects(mcp.call("t3_project_list", {}), /closed/);
});

test("missing, unsafe, expired, wrong-origin and remote runtime credentials make no requests", async t => {
  const { origin, directory, credential, runtime } = await fixture(t, () => assert.fail("Unexpected HTTP request."));
  await assert.rejects(openT3(directory), /--connect/);
  saveCredential(directory, credential, origin, Date.now() - 1);
  await assert.rejects(openT3(directory), /expired/);
  saveCredential(directory, credential, "http://127.0.0.1:1");
  await assert.rejects(openT3(directory), /does not match/);
  saveCredential(directory, credential, origin);
  chmodSync(credential, 0o644);
  await assert.rejects(openT3(directory), /Cannot read the private/);
  writePrivateJson(runtime, { origin: "http://localhost:3773" }, "replace");
  await assert.rejects(openT3(directory), /Cannot verify/);
});

test("Bundled Mac preflight reads T3 metadata and checks the web release without a poll or send", async t => {
  const {root,checkout,directory: scratch}=taskRepo(t);
  const calls:string[]=[];
  const {origin}=await fixture(t, async(req,res)=>{
    assert.equal(req.url,"/mcp");
    assert.equal(req.headers.authorization,"Bearer "+sampleToken);
    if(req.method==="GET") return res.writeHead(405).end();
    if(req.method==="DELETE") return res.writeHead(204).end();
    const message=JSON.parse(await body(req));
    const reply=(result:unknown)=>json(res,{jsonrpc:"2.0",id:message.id,result});
    if(message.method==="initialize") return reply({
      protocolVersion:responseVersion,serverInfo:{name:"fixture",version:"1"},capabilities:{tools:{}},
    });
    if(message.method==="notifications/initialized") return res.writeHead(202).end();
    assert.equal(message.method,"tools/call");
    const tool=message.params.name;
    calls.push(tool);
    assert.ok(["t3_project_list","orchestrator_capabilities"].includes(tool));
    reply({content:[],structuredContent:tool==="t3_project_list" ?
      {projects:[{id:"fixture",workspaceRoot:root}],nextCursor:null} :
      {providers:[{providerInstanceId:"codex",models:["gpt-6.2-sol","gpt-6.3-astra"].map(id=>({
        id,options:[{id:"reasoningEffort",values:["low","medium","high"]}],
      }))}]}});
  });
  const home=process.env.HOME!;
  const dir=path.join(workerStorage({HOME:home}).checkpointDir,"ask-ai");
  saveCredential(dir,path.join(dir,"t3-mcp-oauth.json"),origin);
  const bundle=path.join(scratch,"owner-chat.cjs"), stub=path.join(scratch,"web.cjs");
  await build({entryPoints:["scripts/build/owner-chat.ts"],bundle:true,format:"cjs",platform:"node",outfile:bundle});
  writeFileSync(stub,`
    const assert=require("node:assert/strict");
    Object.defineProperty(process,"platform",{value:"darwin"});
    let requests=0;
    globalThis.fetch=async (url,options)=>{
      assert.equal(options.redirect,"error");
      if(++requests===1) {
        assert.equal(url,"https://estio.co/api/version");
        assert.equal(options.headers,undefined);
        return Response.json({buildId:"fixture-release"});
      }
      assert.equal(requests,2);
      assert.equal(url,"https://estio.co/api/build/chat-relay");
      assert.equal(options.headers.Authorization,"Bearer "+process.env.DEARBUILD_CHAT_RELAY_SECRET);
      const data=JSON.parse(options.body);
      assert.equal(data.action,"preflight");
      assert.equal(data.taskProtocol,2);
      assert.equal(data.routes.length,6);
      assert.equal(data.modelCheck,true);
      assert.equal(data.lateReceipt,true);
      assert.equal(data.completedRead,true);
      assert.equal(data.astraInput,process.env.DEARBUILD_CHAT_ASTRA_INPUT==="1" ? true : undefined);
      return Response.json({buildId:"fixture-release",taskProtocol:2,supportsAskInput:true,modelCheck:true,lateReceipt:true,completedRead:true,taskEvidenceVersion:2,models:data.astraInput ? data.models : ["gpt-6.2-sol"],
        routes:data.routes,queued:0,sending:0,expired:0});
    };
  `);
  const secret=randomBytes(32).toString("hex");
  for (const optIn of ["0","1"]) {
    calls.length=0;
    const {stdout,stderr}=await promisify(childProcess.execFile)(process.execPath,
      ["--require",stub,bundle,"--preflight","fixture-release"],{
        cwd:scratch,timeout:20000,encoding:"utf8",env:{
          NODE_ENV:"test",
          PATH:process.env.PATH,HOME:home,GIT_ALLOW_PROTOCOL:"",DEARBUILD_CHAT_RELAY_SECRET:secret,
          DEARBUILD_CHAT_ASTRA_INPUT:optIn, DEARBUILD_CHAT_TASKS_ENABLED:"1",DEARBUILD_CHAT_MODELS:"gpt-6.2-sol",
          DEARBUILD_CHAT_TASK_MODELS:"gpt-6.2-sol,gpt-6.3-astra",DEARBUILD_T3_PROJECT:"fixture",
          DEARBUILD_T3_ROOT:root,DEARBUILD_CHAT_CHECKOUT:checkout,
        },
      });
    assert.match(stdout,/fixture-release matches/);
    assert.equal(stdout.includes("Chat models gpt-6.2-sol, gpt-6.3-astra"),optIn==="1");
    assert.deepEqual(calls,["t3_project_list","orchestrator_capabilities"]);
    for(const value of [sampleToken,secret,scratch,origin]) assert.ok(!(stdout+stderr).includes(value));
  }
  await t.test("relay errors identify the failed operation without recording private data",async () => {
    writeFileSync(stub,`
      Object.defineProperty(process,"platform",{value:"darwin"});
      globalThis.fetch=async (url,options)=>{
        const secret=process.env.DEARBUILD_CHAT_RELAY_SECRET;
        if(url!=="https://estio.co/api/build/chat-relay" || JSON.parse(options.body).action!=="poll")
          return new Response(null,{status:400});
        if (process.env.FAULT==="network") throw new Error(secret);
        if (process.env.FAULT==="json") return new Response(secret+" private reply");
        return new Response(secret,{status:503,statusText:secret});
      };
    `);
    for (const [fault,reason] of [
      ["network","web poll (connection failed)"], ["json","web poll (invalid response)"],
      ["service","web poll (HTTP 503)"], ["config","relay configuration"],
    ]) {
      await assert.rejects(promisify(childProcess.execFile)(process.execPath,["--require",stub,bundle,"--once"],{
        cwd:scratch,timeout:20000,encoding:"utf8",env:{
          NODE_ENV:"test",PATH:process.env.PATH,HOME:home,GIT_ALLOW_PROTOCOL:"",FAULT:fault,
          DEARBUILD_CHAT_RELAY_SECRET:fault==="config" ? "private reply" : secret,
          DEARBUILD_CHAT_MODELS:"gpt-6.2-sol",DEARBUILD_T3_PROJECT:"fixture",
          DEARBUILD_T3_ROOT:root,DEARBUILD_CHAT_CHECKOUT:checkout,
        },
      }), (error:unknown)=>{
        const {code,stdout,stderr}=error as {code:number;stdout:string;stderr:string};
        assert.equal(code,1);
        for(const value of [sampleToken,secret,scratch,origin,"private reply"]) assert.ok(!(stdout+stderr).includes(value));
        assert.equal(stdout,"");
        assert.equal(stderr.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /,""),
          "Ask AI stopped during "+reason+". Check the original chat before sending again.\n");
        return true;
      });
    }
  });
});
