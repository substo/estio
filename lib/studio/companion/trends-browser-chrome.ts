/**
 * Studio Trends phase 5 (subtask 2): control of the dedicated Trends browser window.
 *
 * The companion starts the system Google Chrome on its own profile folder (trends-browser-profile.ts) with `--remote-debugging-pipe`: the
 * control channel is two private pipe descriptors inherited by this one child, not a TCP port, so no other program can connect to it.
 * Chrome ignores remote debugging on its default profile folder, which keeps this channel away from the user's own browser.
 *
 * Control is used for ONE thing: to find which tab the user is looking at in this window and read its address. The companion reads the
 * address from the browser's target list, not from the page. To pick the visible tab it asks each page of this profile only whether it is
 * visible and focused. It never reads page content, cookies, storage, history or other windows, and never takes a screenshot or types.
 */
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";

export type TabState = { targetId: string; url: string; visible: boolean; focused: boolean };
export type ActiveTab = { ok: true; url: string } | { ok: false; reason: "no_active_tab" | "ambiguous" | "not_a_web_page" | "browser_closed" };

/**
 * The tab to send. One page that is both visible and focused wins. Otherwise a single visible page. Anything else is refused:
 * the companion never guesses between tabs. Only an http(s) address is returned.
 */
export function selectActiveTab(tabs: readonly TabState[]): ActiveTab {
  const focused = tabs.filter(tab => tab.visible && tab.focused);
  const visible = tabs.filter(tab => tab.visible);
  const chosen = focused.length === 1 ? focused[0] : focused.length === 0 && visible.length === 1 ? visible[0] : null;
  if (!chosen) return { ok: false, reason: visible.length === 0 ? "no_active_tab" : "ambiguous" };
  return /^https?:\/\//i.test(chosen.url) ? { ok: true, url: chosen.url } : { ok: false, reason: "not_a_web_page" };
}

export interface ChromeLaunch { executablePath: string; profileDir: string; headless?: boolean; /** First page to open. Defaults to Chrome's own start page. */ startUrl?: string }

/** The fixed argument list. Nothing here weakens the browser (no disabled web security, no extra ports, no remote origins). */
export function trendsChromeArgs(options: ChromeLaunch): string[] {
  return [
    `--user-data-dir=${options.profileDir}`, "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check",
    ...(options.headless ? ["--headless=new"] : []),
    ...(options.startUrl ? [options.startUrl] : []),
  ];
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
/** Chrome's pipe protocol: JSON messages, each ended by a NUL byte. */
export class CdpPipe {
  private nextId = 1;
  private buffer = "";
  private readonly pending = new Map<number, Pending>();
  private closed = false;
  constructor(private readonly output: Writable, input: Readable, private readonly timeoutMs = 10_000) {
    input.setEncoding("utf8");
    input.on("data", chunk => this.onData(chunk as string));
    input.on("close", () => this.fail("browser_closed"));
    input.on("error", () => this.fail("browser_closed"));
    output.on("error", () => this.fail("browser_closed"));
  }
  private onData(chunk: string) {
    this.buffer += chunk;
    if (this.buffer.length > 8 * 1024 * 1024) { this.fail("browser_closed"); return; }
    for (let end = this.buffer.indexOf("\0"); end >= 0; end = this.buffer.indexOf("\0")) {
      const text = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
      let message: { id?: number; result?: unknown; error?: { message?: string } };
      try { message = JSON.parse(text); } catch { continue; }
      if (typeof message.id !== "number") continue;
      const waiting = this.pending.get(message.id);
      if (!waiting) continue;
      this.pending.delete(message.id); clearTimeout(waiting.timer);
      if (message.error) waiting.reject(new Error("cdp_error")); else waiting.resolve(message.result);
    }
  }
  private fail(reason: string) {
    this.closed = true;
    for (const [id, waiting] of this.pending) { this.pending.delete(id); clearTimeout(waiting.timer); waiting.reject(new Error(reason)); }
  }
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("browser_closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("cdp_timeout")); }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.output.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`, error => {
        if (error) { this.pending.delete(id); clearTimeout(timer); reject(new Error("browser_closed")); }
      });
    });
  }
  close() { this.fail("browser_closed"); try { this.output.end(); } catch { /* already closed */ } }
}

const MAX_PAGES = 30;
/** Visible and focused flags for each page of this profile, with the address from the target list. */
export async function readTabStates(pipe: Pick<CdpPipe, "send">): Promise<TabState[]> {
  const { targetInfos } = await pipe.send("Target.getTargets") as { targetInfos?: Array<{ targetId?: string; type?: string; url?: string }> };
  const pages = (targetInfos ?? []).filter(target => target.type === "page" && typeof target.targetId === "string" && typeof target.url === "string").slice(0, MAX_PAGES);
  const tabs: TabState[] = [];
  for (const page of pages) {
    let visible = false, focused = false;
    try {
      const { sessionId } = await pipe.send("Target.attachToTarget", { targetId: page.targetId, flatten: true }) as { sessionId: string };
      try {
        const evaluated = await pipe.send("Runtime.evaluate", { expression: "document.visibilityState === 'visible' ? (document.hasFocus() ? 2 : 1) : 0", returnByValue: true }, sessionId) as { result?: { value?: unknown } };
        const state = evaluated.result?.value;
        visible = state === 1 || state === 2; focused = state === 2;
      } finally { await pipe.send("Target.detachFromTarget", { sessionId }).catch(() => {}); }
    } catch { /* A page that cannot answer is not the active tab. */ }
    tabs.push({ targetId: page.targetId!, url: page.url!, visible, focused });
  }
  return tabs;
}

export interface TrendsBrowser {
  /** The address of the tab the user is looking at in this window. Nothing else about any tab. */
  activeTab(): Promise<ActiveTab>;
  /** Closes the control pipe and the browser. Safe to call again. */
  close(): Promise<void>;
  /** Resolves when the browser process has exited, for any reason. */
  exited: Promise<void>;
  /** Test hook. Do not use in the companion. */
  __pipe?: CdpPipe;
}

export interface LaunchDeps { spawn?: typeof nodeSpawn }
export function launchTrendsBrowser(options: ChromeLaunch, deps: LaunchDeps = {}): TrendsBrowser {
  const child: ChildProcess = (deps.spawn ?? nodeSpawn)(options.executablePath, trendsChromeArgs(options), {
    // fd 3: we write, Chrome reads. fd 4: Chrome writes, we read.
    stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], shell: false, detached: false,
  });
  const pipe = new CdpPipe(child.stdio[3] as Writable, child.stdio[4] as Readable);
  let done = false;
  const exited = new Promise<void>(resolve => {
    child.once("exit", () => { done = true; resolve(); });
    child.once("error", () => { done = true; resolve(); });
  });
  return {
    exited,
    // The pipe is exposed for tests only (a test owns its own headless browser). The companion never uses it for anything but activeTab().
    __pipe: pipe,
    async activeTab() {
      if (done) return { ok: false, reason: "browser_closed" };
      try { return selectActiveTab(await readTabStates(pipe)); } catch { return { ok: false, reason: "browser_closed" }; }
    },
    async close() {
      if (done) return;
      try { await pipe.send("Browser.close"); } catch { /* fall through to the signal */ }
      pipe.close();
      const timer = setTimeout(() => { if (!done) child.kill("SIGKILL"); }, 5000);
      timer.unref();
      if (!done) child.kill("SIGTERM");
      await exited; clearTimeout(timer);
    },
  };
}
