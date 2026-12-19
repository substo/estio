import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, KeyInput, LaunchOptions } from "puppeteer-core";
import type { TrendsPlatform } from "../../contract";
import { parseTrendsLink } from "../../link-intake";
import { relayHostIssue } from "../relay-policy";
import { cloudChromeOptions } from "./chromium";
import { INTERACTIVE_MAX_FRAME, INTERACTIVE_VIEWPORTS, type BrowserInput, type InteractiveViewportKind } from "./interactive-protocol";

const PROVIDER_DOCUMENTS: Record<TrendsPlatform, readonly string[]> = {
  instagram: ["www.instagram.com", "instagram.com"],
  facebook: ["www.facebook.com", "facebook.com", "m.facebook.com"],
  tiktok: ["www.tiktok.com", "tiktok.com", "m.tiktok.com"],
  youtube: ["www.youtube.com", "youtube.com", "m.youtube.com", "accounts.google.com", "consent.youtube.com"],
};
const LOGOUT = /\/(?:logout(?:_ajax)?|log-out|signout|sign-out)(?:[/.]|$)/i;

export interface OwnerBrowser {
  frame(): Promise<Uint8Array>;
  input(input: BrowserInput): Promise<void>;
  currentUrl(): Promise<string | null>;
  closed: Promise<void>;
  close(): Promise<void>;
}

export interface OwnerBrowserOptions {
  url: string;
  platform: TrendsPlatform;
  suffixes: string[];
  requests: number;
  viewport?: InteractiveViewportKind;
  proxyPort: number;
  signal: AbortSignal;
}

export async function launchOwnerChromium(
  { url, platform, suffixes, requests, proxyPort, signal, viewport = "desktop" }: OwnerBrowserOptions,
  root: string,
  launch: (options: LaunchOptions) => Promise<Browser>,
): Promise<OwnerBrowser> {
  const profile = await mkdtemp(join(root, "profile-"));
  const stopped = new AbortController();
  const active = AbortSignal.any([signal, stopped.signal]);
  let browser: Browser | undefined;
  let closing: Promise<void> | undefined;
  let logoutTimer: NodeJS.Timeout | undefined;
  function close() {
    return closing ??= (async () => {
      active.removeEventListener("abort", onAbort);
      clearTimeout(logoutTimer);
      stopped.abort();
      try { await browser?.close(); }
      finally { await rm(profile, { recursive: true, force: true, maxRetries: 3 }); }
    })();
  }
  function onAbort() { void close().catch(() => undefined); }
  function allowed(value: URL, document: boolean) {
    return value.protocol === "https:" && !value.username && !value.password && !value.port &&
      !relayHostIssue(value.hostname, 443, suffixes) && (!document || PROVIDER_DOCUMENTS[platform].includes(value.hostname));
  }

  try {
    active.throwIfAborted();
    if (!allowed(new URL(url), true)) throw new Error("Unapproved start page");
    const options = cloudChromeOptions(proxyPort, profile, active);
    browser = await launch({
      ...options,
      defaultViewport: INTERACTIVE_VIEWPORTS[viewport],
      ignoreDefaultArgs: ["--disable-popup-blocking"],
      args: [...(options.args ?? []), "--disable-save-password-bubble", "--disable-breakpad", "--disk-cache-size=1"],
    });
    active.addEventListener("abort", onAbort, { once: true });
    active.throwIfAborted();
    let resolveClosed!: () => void;
    const closed = new Promise<void>(resolve => { resolveClosed = resolve; });
    browser.once("disconnected", () => { resolveClosed(); onAbort(); });
    const context = await browser.createBrowserContext({ downloadBehavior: { policy: "deny" } });
    const page = await context.newPage();
    page.on("popup", onAbort);
    page.on("close", onAbort);
    page.on("error", onAbort);
    page.on("dialog", dialog => { void dialog.dismiss().catch(onAbort); });
    page.on("framenavigated", frame => {
      if (frame !== page.mainFrame()) return;
      try {
        const destination = new URL(frame.url());
        if (!allowed(destination, true) || LOGOUT.test(destination.pathname)) onAbort();
      } catch { onAbort(); }
    });
    await page.setBypassServiceWorker(true);
    await page.setCacheEnabled(false);
    const cdp = await page.createCDPSession();
    const { frameTree } = await cdp.send("Page.getFrameTree");
    let count = 0;
    cdp.on("Fetch.requestPaused", event => {
      void (async () => {
        const value = new URL(event.request.url);
        const document = event.resourceType === "Document";
        const topLevel = document && event.frameId === frameTree.frame.id;
        const loginHost = PROVIDER_DOCUMENTS[platform].includes(value.hostname);
        if (loginHost && allowed(value, false) && LOGOUT.test(value.pathname)) {
          if (logoutTimer) return onAbort();
          // Give the native provider one bounded chance to receive the logout before erasing the session.
          logoutTimer = setTimeout(onAbort, 1500);
          await cdp.send("Fetch.continueRequest", { requestId: event.requestId, interceptResponse: true });
          return;
        }
        if (++count > requests) return onAbort();
        if (!allowed(value, topLevel) || event.resourceType === "Media") {
          if (topLevel) return onAbort();
          await cdp.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "BlockedByClient" });
          return;
        }
        await cdp.send("Fetch.continueRequest", { requestId: event.requestId });
      })().catch(onAbort);
    });
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    // Start the fixed provider page only. All later browser actions come from the owner.
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 12_000 });
    active.throwIfAborted();
    if (!response || !allowed(new URL(page.url()), true)) throw new Error("Provider unavailable");

    return {
      async frame() {
        active.throwIfAborted();
        if (logoutTimer) throw new Error("Session ended");
        const frame = await page.screenshot({ type: "jpeg", quality: 60, captureBeyondViewport: false });
        active.throwIfAborted();
        if (frame.byteLength > INTERACTIVE_MAX_FRAME) throw new Error("Display limit");
        return frame;
      },
      async currentUrl() {
        active.throwIfAborted();
        if (logoutTimer) throw new Error("Session ended");
        const parsed = parseTrendsLink(page.url());
        return parsed.ok && parsed.link.platform === platform && parsed.link.kind !== "short_link" ? parsed.link.canonicalUrl : null;
      },
      async input(input) {
        active.throwIfAborted();
        if (logoutTimer) throw new Error("Session ended");
        if (input.type === "click") {
          if (viewport === "phone") await page.touchscreen.tap(input.x, input.y);
          else await page.mouse.click(input.x, input.y);
        }
        else if (input.type === "scroll") await page.mouse.wheel({ deltaY: input.delta });
        else if (input.type === "character") {
          if (/^[ -~]$/.test(input.value)) await page.keyboard.press(input.value as KeyInput);
          else await page.keyboard.sendCharacter(input.value);
        }
        else if (input.shift && input.key === "Tab") {
          await page.keyboard.down("Shift");
          try { await page.keyboard.press("Tab"); }
          finally { await page.keyboard.up("Shift"); }
        } else await page.keyboard.press(input.key);
        active.throwIfAborted();
      },
      closed,
      close,
    };
  } catch {
    await close();
    throw new Error("Interactive browser unavailable");
  }
}
