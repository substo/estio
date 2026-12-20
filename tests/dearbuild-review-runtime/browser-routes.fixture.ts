import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { POST as library } from "./library.fixture";
import { POST as post } from "./review.fixture";

function reply(body: string, type = "text/html") {
  return new Response(body, { headers: { "content-type": type + ";charset=utf-8", "cache-control": "private, no-store" } });
}

export function asset(request: Request) {
  const name = new URL(request.url).pathname.split("/").pop()!;
  const files = JSON.parse(readFileSync("assets.json", "utf8"));
  if (!Object.hasOwn(files, name)) return new Response(null, { status: 404 });
  return reply(files[name], name === "page.css" ? "text/css" : "text/javascript");
}

export function opener() {
  return reply(`<!doctype html><button disabled>Open</button><button id="cancel">Cancel</button>
    <script type="module" src="/studio/assets/opener.js"></script>`);
}

function page(render = "") {
  return reply(`<!doctype html><meta name="viewport" content="width=device-width">
    <link rel="stylesheet" href="/studio/assets/page.css"><body ${render ? 'data-render="' + render + '"' : ""}>
    <div data-app-shell></div><script type="module" src="/studio/assets/main.js"></script>`);
}

export function ordinary() { return page(); }

// Chrome can substitute its own error document or discard an empty response.
// Verify denials at the handler, before the browser handles them.
function denial(response: Response) {
  if (response.body || response.headers.has("location") || response.headers.has("set-cookie"))
    throw new Error("Unexpected denial payload");
  return response;
}

export async function render(request: Request) {
  const response = await library(request);
  if (!response.ok) return denial(response);
  const id = await response.text();
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("Missing public render ID");
  return page(id);
}

export async function review(request: Request) {
  if (request.headers.get("x-dearbuild-review-action") !== "note") {
    const response = await post(request);
    return response.ok ? response : denial(response);
  }
  // Only for assertions, never admission or capture. The actual handler reads the original.
  const copy = request.clone();
  const response = await post(request);
  const digest = async (input: Request | Response) =>
    createHash("sha256").update(new Uint8Array(await input.arrayBuffer())).digest("hex");
  appendFileSync("notes", JSON.stringify({ status: response.status, body: await digest(copy),
    receipt: await digest(response.clone()) }) + "\n");
  if (!response.ok) return denial(response);
  if (response.status === 200 && existsSync("lose-reply")) writeFileSync("disconnect", "");
  return response;
}
