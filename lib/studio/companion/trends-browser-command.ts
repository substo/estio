/**
 * Studio Trends phase 5 (subtask 2): the `trends-browser` and `trends-send` commands.
 *
 *   trends-browser   Opens the system Google Chrome on the dedicated Trends profile and stays running as the owner of that window's
 *                    control pipe. The user signs in to platforms there, by hand. Quit Chrome (Cmd+Q) or press Ctrl+C to end it.
 *   trends-send      Sends the page the user is looking at in that window to Trends. Asks the running trends-browser through a private
 *                    socket in the profile folder (mode 0600, the user only). `--url <https link>` sends that one link instead and needs
 *                    no browser.
 *
 * The companion never types a credential, never solves a challenge or consent page, never reads another window or the user's own browser,
 * and never copies a profile or cookies.
 */
import { createConnection, createServer, type Server } from "node:net";
import { chmod, rm } from "node:fs/promises";
import { join } from "node:path";
import { findChrome } from "./youtube-search";
import { launchTrendsBrowser, type ActiveTab, type TrendsBrowser } from "./trends-browser-chrome";
import { CONTROL_SOCKET_FILE, assertSafeTrendsProfile, ensureProfileIdentity, trendsBrowserProfile } from "./trends-browser-profile";
import { checkSendableUrl, sendMessage, sendToTrends, type SendResult } from "./trends-browser-send";
import type { TrendsDeviceApi } from "./trends-browser-api";

export interface ControlReply { ok: boolean; message: string }

/** The one request the control socket accepts. Anything else is closed without a reply. */
export function startControlServer(socketPath: string, handler: () => Promise<ControlReply>): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer(socket => {
      socket.setEncoding("utf8"); socket.setTimeout(30_000, () => socket.destroy());
      let input = "";
      socket.on("data", chunk => {
        input += chunk;
        if (input.length > 256) { socket.destroy(); return; }
        if (!input.includes("\n")) return;
        let request: { action?: unknown };
        try { request = JSON.parse(input.split("\n")[0]); } catch { socket.destroy(); return; }
        if (request.action !== "send") { socket.destroy(); return; }
        handler().then(reply => socket.end(`${JSON.stringify(reply)}\n`), () => socket.end(`${JSON.stringify({ ok: false, message: "Could not send." })}\n`));
      });
      socket.on("error", () => {});
    });
    server.once("error", reject);
    server.listen(socketPath, () => { chmod(socketPath, 0o600).then(() => resolve(server), reject); });
  });
}

/** Asks a running trends-browser to send its active tab. Null when none is running. */
export function askRunningBrowser(socketPath: string, timeoutMs = 45_000): Promise<ControlReply | null> {
  return new Promise(resolve => {
    const socket = createConnection(socketPath);
    let output = ""; let settled = false;
    const done = (value: ControlReply | null) => { if (!settled) { settled = true; socket.destroy(); resolve(value); } };
    socket.setEncoding("utf8"); socket.setTimeout(timeoutMs, () => done(null));
    socket.on("connect", () => socket.write(`${JSON.stringify({ action: "send" })}\n`));
    socket.on("data", chunk => { output += chunk; if (output.length > 4096) done(null); });
    socket.on("end", () => {
      try { const reply = JSON.parse(output.trim()) as ControlReply; done(typeof reply.ok === "boolean" && typeof reply.message === "string" ? reply : null); } catch { done(null); }
    });
    socket.on("error", () => done(null));
  });
}

export interface TrendsBrowserCommandDeps {
  profileDir?: string;
  env?: Record<string, string | undefined>;
  findChrome?: () => Promise<string | null>;
  launch?: typeof launchTrendsBrowser;
  api: Pick<TrendsDeviceApi, "share">;
  signal?: AbortSignal;
  print?: (line: string) => void;
}

export async function findTrendsChrome(env: Record<string, string | undefined> = process.env): Promise<string | null> {
  return findChrome({ ...env, STUDIO_YOUTUBE_CHROME: env.STUDIO_TRENDS_CHROME ?? env.STUDIO_YOUTUBE_CHROME } as unknown as NodeJS.ProcessEnv);
}

/** Opens the window and serves Send requests until Chrome quits or the signal aborts. Returns when the window and the socket are gone. */
export async function runTrendsBrowser(deps: TrendsBrowserCommandDeps): Promise<void> {
  const print = deps.print ?? (line => console.log(line));
  const profile = assertSafeTrendsProfile(deps.profileDir ?? trendsBrowserProfile(undefined, deps.env));
  const chrome = await (deps.findChrome ?? (() => findTrendsChrome(deps.env)))();
  if (!chrome) throw new Error("trends_browser_missing");
  await ensureProfileIdentity(profile);
  const socketPath = join(profile, CONTROL_SOCKET_FILE);
  await rm(socketPath, { force: true });
  const browser: TrendsBrowser = (deps.launch ?? launchTrendsBrowser)({ executablePath: chrome, profileDir: profile });
  const server = await startControlServer(socketPath, async () => {
    const result = await sendToTrends({ api: deps.api, activeTab: () => browser.activeTab() }, {});
    return { ok: result.ok, message: sendMessage(result) };
  });
  print("Trends browser is open on its own profile. Sign in to a platform there by hand. Run trends-send to send the page you are looking at.");
  const abort = () => { void browser.close(); };
  deps.signal?.addEventListener("abort", abort, { once: true });
  try {
    if (deps.signal?.aborted) abort();
    await browser.exited;
  } finally {
    deps.signal?.removeEventListener("abort", abort);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(socketPath, { force: true });
    await browser.close();
  }
}

/** `trends-send`: a given link goes straight to the server. Without one, the running trends-browser sends its active tab. */
export async function runTrendsSend(deps: { api: Pick<TrendsDeviceApi, "share">; url?: string; profileDir?: string; env?: Record<string, string | undefined>; print?: (line: string) => void }): Promise<SendResult | ControlReply> {
  const print = deps.print ?? (line => console.log(line));
  if (deps.url !== undefined) {
    const result = await sendToTrends({ api: deps.api }, { url: deps.url });
    print(sendMessage(result));
    return result;
  }
  const profile = assertSafeTrendsProfile(deps.profileDir ?? trendsBrowserProfile(undefined, deps.env));
  const reply = await askRunningBrowser(join(profile, CONTROL_SOCKET_FILE));
  const outcome = reply ?? { ok: false, message: sendMessage({ ok: false, reason: "browser_closed" }) };
  print(outcome.message);
  return outcome;
}
export { checkSendableUrl };
export type { ActiveTab };
