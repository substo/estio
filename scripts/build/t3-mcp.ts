import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import childProcess from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { privateDirectory, readPrivateJson, writePrivateJson } from "../../lib/build/worker-storage";

const host = "127.0.0.1";
const scopes = ["orchestration:read", "orchestration:operate"];
// T3 advertises the two base scopes. The local consent screen adds both
// extra scopes only when the owner selects Full access.
const fullScopes = [...scopes, "settings:write", "source-control:write"];
const fullCredential = "t3-mcp-full-access.json";
const tools = new Set([
  "t3_project_list",
  "t3_thread_list",
  "t3_thread_launch",
  "t3_thread_read",
  "t3_thread_send",
  "t3_thread_configure",
  "t3_thread_wait",
  "t3_pending_request",
  "orchestrator_capabilities",
]);
const credentialName = "t3-mcp-oauth.json";
const httpTimeout = 10_000;
const waitTimeout = 55_000;
const consentTimeout = 180_000;
const responseLimit = 16 * 1024 * 1024;

class T3Timeout extends Error {}
// Only static messages from this class may reach the terminal. Never log response bodies or callback URLs.
export class T3ConsentError extends Error {}

function installedOrigin() {
  if (process.platform !== "darwin") throw new Error("Run the local T3 Code client on the Mac.");
  try {
    const runtime = readPrivateJson(path.join(homedir(), ".t3", "userdata", "server-runtime.json"));
    const origin: unknown = runtime?.origin;
    if (typeof origin === "string" && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin) &&
        new URL(origin).origin === origin) return origin;
  } catch {
    // The local path and contents are private.
  }
  throw new Error("Cannot verify the installed T3 Code service. Start T3 Code on this Mac.");
}

function supported(value: unknown, ...expected: string[]) {
  return Array.isArray(value) && expected.every(item => value.includes(item));
}

function exactScopes(value: unknown, scopes: string[]) {
  return typeof value === "string" && value.split(" ").length === scopes.length && supported(value.split(" "), ...scopes);
}

function bearer(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._~+\/-]+=*$/.test(value);
}

// A direct HTTP socket keeps requests on loopback even if the process has a proxy.
// The transport never processes a Location header or sends browser cookies.
function directFetch(url: URL, init: RequestInit = {}, timeout = httpTimeout): Promise<Response> {
  const body = init.body;
  if (body != null && typeof body !== "string") throw new Error("Invalid local T3 Code request body.");
  const deadline = AbortSignal.timeout(timeout);
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  const headers = new Headers(init.headers);
  if (typeof body === "string") headers.set("Content-Length", String(Buffer.byteLength(body)));
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: init.method, agent: false, headers: Object.fromEntries(headers), signal,
    }, incoming => {
      const status = incoming.statusCode ?? 500;
      if (status < 200 || status > 599 || (status >= 300 && status < 400)) {
        incoming.destroy();
        reject(new Error("Invalid local T3 Code HTTP status."));
        return;
      }
      const noBody = status === 204 || status === 205;
      if (noBody) incoming.resume();
      let bytes = 0;
      const stream = noBody ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>)
        .pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength;
            if (bytes > responseLimit) controller.error(new Error("T3 Code response exceeds the size limit."));
            else controller.enqueue(chunk);
          },
        }));
      resolve(new Response(stream, { status, headers: incoming.headers as HeadersInit }));
    });
    req.on("error", () => reject(deadline.aborted ? new T3Timeout() : new Error("Local T3 Code request failed.")));
    req.end(body ?? undefined);
  });
}

async function oauthJson(url: URL, stage: string, init?: RequestInit) {
  try {
    const response = await directFetch(url, init);
    if (!response.ok || response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      await response.body?.cancel();
      throw new Error();
    }
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new T3ConsentError(`T3 Code OAuth ${stage} failed.`);
  }
}

function sameOriginEndpoint(value: unknown, origin: string) {
  if (typeof value !== "string") throw new T3ConsentError("T3 Code advertised an invalid OAuth endpoint.");
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (!url || url.origin !== origin || url.username || url.password || url.hash)
    throw new T3ConsentError("T3 Code advertised an invalid OAuth endpoint.");
  return url;
}

function openBrowser(url: URL) {
  return new Promise<void>((resolve, reject) => {
    childProcess.execFile("/usr/bin/open", [url.href], { timeout: httpTimeout }, error => {
      if (error) reject(new T3ConsentError("Cannot open the T3 Code consent page."));
      else resolve();
    });
  });
}

async function loopbackGrant(state: string, expectedIssuer: string, requireIssuer: boolean, launch: (uri: string) => Promise<string>) {
  const server = createServer();
  const deadline = AbortSignal.timeout(consentTimeout);
  try {
    return await new Promise<{ code: string; clientId: string; redirectUri: string }>((resolve, reject) => {
      deadline.addEventListener("abort", () => reject(new T3ConsentError("T3 Code consent timed out.")), { once: true });
      server.once("error", () => reject(new T3ConsentError("Cannot listen for T3 Code consent.")));
      server.listen(0, host, () => {
        const { port } = server.address() as AddressInfo;
        const callbackOrigin = `http://${host}:${port}`;
        const redirectUri = callbackOrigin + "/oauth/callback";
        let accepted = false;
        const code = new Promise<string>((accept, deny) => {
          server.on("request", (req, res) => {
            const target = req.url && URL.canParse(req.url, callbackOrigin) ? new URL(req.url, callbackOrigin) : undefined;
            const params = target?.searchParams;
            const issuer = params?.getAll("iss") ?? [];
            const stateValues = params?.getAll("state") ?? [];
            const codes = params?.getAll("code") ?? [];
            const errors = params?.getAll("error") ?? [];
            const valid = !accepted && req.method === "GET" && req.headers.host === `${host}:${port}` &&
              target?.origin === callbackOrigin && target.pathname === "/oauth/callback" &&
              stateValues.length === 1 && stateValues[0] === state &&
              ((!requireIssuer && issuer.length === 0) || (issuer.length === 1 && issuer[0] === expectedIssuer)) &&
              ((codes.length === 1 && codes[0] && errors.length === 0) ||
               (errors.length === 1 && errors[0] && codes.length === 0));
            const nonce = randomBytes(18).toString("base64");
            res.writeHead(valid ? 200 : 400, {
              "Content-Type": "text/html; charset=utf-8",
              "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
              "Cache-Control": "no-store",
              "Referrer-Policy": "no-referrer",
              Connection: "close",
            });
            if (!valid) {
              res.end("Invalid T3 Code callback.");
              return;
            }
            accepted = true;
            const failure = errors[0] === "access_denied" ? "T3 Code denied access." : "T3 Code could not complete authorization.";
            const message = errors.length ? failure : "T3 Code answered. Close this tab and return to DearBuild.";
            res.end(`<!doctype html><title>DearBuild Ask AI</title><script nonce="${nonce}">history.replaceState(null,"","/done")</script><p>${message}</p><p>Keep this page private. No link or code is needed.</p>`, () => {
              if (errors.length) deny(new T3ConsentError(failure));
              else accept(codes[0]);
            });
          });
        });
        void Promise.all([code, launch(redirectUri)]).then(
          ([code, clientId]) => resolve({ code, clientId, redirectUri }),
          reject,
        );
      });
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export async function connectT3(directory: string, fullProject?: string): Promise<void> {
  if (process.platform !== "darwin" || !process.argv.includes("--connect"))
    throw new T3ConsentError("Connect to T3 Code with an explicit --connect on the Mac.");
  if (fullProject !== undefined && (!fullProject.trim() || !process.argv.includes("--full-access")))
    throw new T3ConsentError("Full access requires --connect --full-access and a configured project.");
  const origin = installedOrigin();
  const scope = scopes.join(" ");
  privateDirectory(directory);
  const resource = origin + "/mcp";
  const [protectedResource, authorizationServer] = await Promise.all([
    oauthJson(new URL(origin + "/.well-known/oauth-protected-resource/mcp"), "resource discovery"),
    oauthJson(new URL(origin + "/.well-known/oauth-authorization-server"), "issuer discovery"),
  ]);
  if (protectedResource.resource !== resource || !supported(protectedResource.authorization_servers, origin) ||
      !supported(protectedResource.scopes_supported, ...scopes) || !supported(protectedResource.bearer_methods_supported, "header") ||
      authorizationServer.issuer !== origin || !supported(authorizationServer.scopes_supported, ...scopes) ||
      !supported(authorizationServer.response_types_supported, "code") ||
      !supported(authorizationServer.grant_types_supported, "authorization_code") ||
      !supported(authorizationServer.token_endpoint_auth_methods_supported, "none") ||
      !supported(authorizationServer.code_challenge_methods_supported, "S256"))
    throw new T3ConsentError("The installed T3 Code service did not advertise the required OAuth support.");

  const registration = sameOriginEndpoint(authorizationServer.registration_endpoint, origin);
  const authorization = sameOriginEndpoint(authorizationServer.authorization_endpoint, origin);
  const tokenUrl = sameOriginEndpoint(authorizationServer.token_endpoint, origin);
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  const grant = await loopbackGrant(state, origin, authorizationServer.authorization_response_iss_parameter_supported === true,
    async redirectUri => {
      const client = await oauthJson(registration, "client registration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: fullProject ? "DearBuild tasks (Full access)" : "DearBuild Ask AI", redirect_uris: [redirectUri], grant_types: ["authorization_code"],
          response_types: ["code"], token_endpoint_auth_method: "none", scope,
        }),
      });
      if (typeof client.client_id !== "string" || !client.client_id.trim() || client.client_secret !== undefined ||
          (client.token_endpoint_auth_method !== undefined && client.token_endpoint_auth_method !== "none"))
        throw new T3ConsentError("T3 Code did not register a public OAuth client.");
      const params = {
        response_type: "code", client_id: client.client_id, redirect_uri: redirectUri, resource, scope, state,
        code_challenge: challenge, code_challenge_method: "S256", prompt: "consent",
      };
      for (const [key, value] of Object.entries(params)) authorization.searchParams.set(key, value);
      await openBrowser(authorization);
      return client.client_id;
    });

  const requestedAt = Date.now();
  const token = await oauthJson(tokenUrl, "code exchange", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: grant.clientId, code: grant.code,
      redirect_uri: grant.redirectUri, code_verifier: verifier, resource,
    }).toString(),
  });
  const lifetime = token.expires_in;
  if (fullProject && !exactScopes(token.scope, fullScopes))
    throw new T3ConsentError("T3 Code did not confirm Full access. The previous connection is unchanged.");
  if (!fullProject && token.scope !== undefined && !exactScopes(token.scope, scopes))
    throw new T3ConsentError("Choose Supervised in T3 Code for conversation read and operate access.");
  if (!bearer(token.access_token)) throw new T3ConsentError("T3 Code returned an unsupported token format.");
  if (typeof token.token_type !== "string" || token.token_type.toLowerCase() !== "bearer" ||
      typeof lifetime !== "number" || !Number.isSafeInteger(lifetime) || lifetime <= 0 ||
      !Number.isSafeInteger(requestedAt + lifetime * 1000))
    throw new T3ConsentError("T3 Code returned an unusable OAuth credential.");

  writePrivateJson(path.join(directory, fullProject ? fullCredential : credentialName), {
    ...(fullProject ? {version: 2, projectId: fullProject, scope: fullScopes.join(" ")} : {version: 1, scope}),
    origin, accessToken: token.access_token, expiresAt: requestedAt + lifetime * 1000,
  }, "replace");
}

export type InterruptRun=(threadId:string,runId:string,turnId:string)=>Promise<void>;
type T3Client = {
  interruptCapability:()=>Promise<InterruptRun | undefined>;
  settleCapability:()=>Promise<(((threadId:string)=>Promise<void>) & {reopen?:(threadId:string)=>Promise<void>})|undefined>;
  call: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  close: () => Promise<void>;
};

function mcpError(error: unknown, action: string, reconnect: string) {
  if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403))
    return new Error("T3 Code rejected the local credential. " + reconnect);
  if (error instanceof T3Timeout || (error instanceof McpError && error.code === ErrorCode.RequestTimeout))
    return new Error(`T3 Code timed out during ${action}.`);
  return new Error(`T3 Code failed during ${action}.`);
}

export async function openT3(directory: string, fullProject?: string): Promise<T3Client> {
  const origin = installedOrigin();
  if (fullProject !== undefined && !fullProject.trim()) throw Error("Missing Full access project.");
  const reconnect = fullProject ? "Run Ask AI with --connect --full-access for this project."
    : "Run Ask AI with --connect to grant local T3 Code access.";
  const resource = new URL(origin + "/mcp");
  const saved = (() => {
    try {
      privateDirectory(directory, false);
      return readPrivateJson(path.join(directory, fullProject ? fullCredential : credentialName));
    }
    catch { throw new Error("Cannot read the private T3 Code credential. " + reconnect); }
  })();
  if (saved?.version !== (fullProject ? 2 : 1) || saved.origin !== origin ||
      (fullProject && saved.projectId !== fullProject) || !exactScopes(saved.scope, fullProject ? fullScopes : scopes) ||
      !bearer(saved.accessToken) || !Number.isSafeInteger(saved.expiresAt))
    throw new Error("The saved T3 Code credential does not match this service. " + reconnect);
  const checkExpiry = () => {
    if (saved.expiresAt <= Date.now()) throw new Error("The T3 Code credential expired. " + reconnect);
  };
  checkExpiry();

  const fetch: FetchLike = (input, init) => {
    checkExpiry();
    if (String(input) !== resource.href) throw new Error("T3 Code MCP request left the local resource.");
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${saved.accessToken}`);
    const timeout = init?.method === "DELETE" ? httpTimeout : waitTimeout;
    return directFetch(resource, { ...init, headers }, timeout);
  };
  const transport = new StreamableHTTPClientTransport(resource, {
    fetch, reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
  });
  const client = new Client({ name: "DearBuild Ask AI", version: "1.0.0" });
  try {
    await client.connect(transport, { timeout: httpTimeout });
  } catch (error) {
    await client.close();
    throw mcpError(error, "initialization", reconnect);
  }

  let closing: Promise<void> | undefined;
  // Never send a thread-only interrupt. Older hosts without the exact-run
  // selector keep their normal question, plan and pause behavior.
  async function interruptCapability():Promise<InterruptRun | undefined> {
    let cursor:string|undefined;
    try {
      for(let page=0;page<8;page++){
        checkExpiry();
        const result=await client.listTools({cursor},{timeout:httpTimeout});
        const tool=result.tools.find(item=>item.name==="t3_thread_interrupt");
        if(tool){
          const fields=tool.inputSchema.properties;
          if(!fields || !Object.hasOwn(fields,"runId") || !Object.hasOwn(fields,"threadId") ||
             !Object.hasOwn(fields,"clientRequestId")) return;
          return async(threadId,runId,turnId)=>{
            const valid=(id:string)=>typeof id==="string" && /^[^\s\x00-\x1f]{1,500}$/.test(id);
            if(closing || !valid(threadId) || !valid(runId) || !valid(turnId)) throw Error("Invalid stop request");
            checkExpiry();
            const result=await client.callTool({name:"t3_thread_interrupt",arguments:{
              threadId,runId,clientRequestId:"dearbuild-stop-"+turnId,
            }},undefined,{timeout:httpTimeout});
            const data=result.structuredContent;
            if(result.isError || !data || typeof data!=="object" ||
               !("threadId" in data) || data.threadId!==threadId || !("runId" in data) || data.runId!==runId ||
               !("status" in data) ||
               !["interrupt_requested","interrupted","cancelled","completed"].includes(String(data.status)))
              throw Error("No matching stop receipt");
          };
        }
        if(!result.nextCursor || result.nextCursor===cursor) return;
        cursor=result.nextCursor;
      }
    } catch { return; }
  }
  return {
    interruptCapability,
    // This capability has no general organization action. Omitted thread
    // IDs would target the caller and must never reach T3.
    async settleCapability() {
      let cursor:string|undefined;
      try {
        for(let page=0;page<8;page++) {
          const result=await client.listTools({cursor},{timeout:httpTimeout});
          const item=result.tools.find(t=>t.name==="t3_thread_organize");
          if(item) {
            const props=item.inputSchema.properties as Record<string,{type?:string;enum?:string[]}>|undefined;
            if(props?.threadId?.type!=="string" || !Array.isArray(props.action?.enum) ||
              !props.action.enum.includes("settle")) return;
            const actionFor=(action:"settle"|"unsettle")=>async(threadId:string)=>{
              if(closing || typeof threadId!=="string" || !/^[^\s\x00-\x1f]{1,500}$/.test(threadId))
                throw Error("Invalid T3 settlement target");
              checkExpiry();
              const result=await client.callTool({name:"t3_thread_organize",arguments:{action,threadId}},
                undefined,{timeout:httpTimeout});
              if(result.isError) throw Error("T3 settlement failed");
            };
            return Object.assign(actionFor("settle"),props.action.enum.includes("unsettle") ?
              {reopen:actionFor("unsettle")} : {});
          }
          if(!result.nextCursor || result.nextCursor===cursor) return;
          cursor=result.nextCursor;
        }
      } catch { return; }
    },
    async call(tool, args) {
      if (tool === "t3_thread_launch" && args.runtimeMode === "full-access" &&
          (!fullProject || args.projectId !== fullProject || args.interactionMode !== "default" ||
           (args.workspaceStrategy as {type?:unknown} | undefined)?.type !== "worktree"))
        throw Error("Full access requires a new task in the authorized project.");
      if (!tools.has(tool)) throw new Error("T3 Code tool is outside the Ask AI allowlist.");
      if (closing) throw new Error("The T3 Code connection is closed.");
      checkExpiry();
      const timeout = tool === "t3_thread_wait" ? waitTimeout : httpTimeout;
      let result;
      try {
        result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout });
      } catch (error) {
        throw mcpError(error, tool, reconnect);
      }
      if (result.isError || result.structuredContent === undefined)
        throw new Error(`T3 Code did not return a successful structured result for ${tool}.`);
      return result.structuredContent;
    },
    close() {
      closing ??= transport.terminateSession().catch(() => undefined).finally(() => client.close());
      return closing;
    },
  };
}
