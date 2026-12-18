import { chmod, mkdtemp, rm, statfs } from "node:fs/promises";
import { join } from "node:path";
import type { LaunchOptions, Browser, Protocol } from "puppeteer";
import { CloudBrowserRefusal, type CloudBrowser } from "./session";

const TMPFS_MAGIC = 0x01021994;
const LAUNCH_MS = 8_000;
const NAVIGATION_MS = 15_000;

export function cloudChromeOptions(proxyPort: number, profile: string, signal: AbortSignal): LaunchOptions {
  return {
    headless: true,
    pipe: true,
    userDataDir: profile,
    timeout: LAUNCH_MS,
    protocolTimeout: NAVIGATION_MS,
    signal,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    env: { HOME: profile, TMPDIR: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile, PATH: process.env.PATH },
    // Keep Chromium sandboxing and the bundled browser's default background-network restrictions.
    args: [
      `--proxy-server=socks5://127.0.0.1:${proxyPort}`,
      "--proxy-bypass-list=<-loopback>",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      "--disable-quic",
      "--disable-dns-prefetch",
      "--disable-preconnect",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-features=DnsOverHttps,MediaRouter,NetworkTimeServiceQuerying,OptimizationHints,SpeculationRulesPrefetch,Prerender2",
    ],
  };
}

function requiresUser(url: string): boolean {
  const { hostname, pathname } = new URL(url);
  return /^(accounts\.google\.com|consent\.youtube\.com)$/.test(hostname) ||
    /\/(login|signin|challenge|checkpoint|captcha|consent|sorry)(?:[/.]|$)/i.test(pathname);
}

function responseDenial(request: Protocol.Fetch.RequestPausedEvent, url: string): CloudBrowserRefusal | null {
  if (request.responseErrorReason) return new CloudBrowserRefusal("unavailable");
  const status = request.responseStatusCode;
  if (status === undefined) return null;
  const header = (name: string) => request.responseHeaders?.find(h => h.name.toLowerCase() === name)?.value;
  const redirect = header("location");
  if ([401, 403, 429].includes(status) || (status >= 300 && status < 400 && redirect && requiresUser(new URL(redirect, url).href))) {
    return new CloudBrowserRefusal("browser_access_required");
  }
  if (status < 200 || status >= 300 || !/^text\/html(?:;|$)/i.test(header("content-type") ?? "") || header("content-disposition")) {
    return new CloudBrowserRefusal("destination_not_allowed");
  }
  return null;
}

/** Test callers provide a synthetic browser and a private scratch directory. Runtime uses the factory below. */
export function createCloudChromium(root: string, launch: (options: LaunchOptions) => Promise<Browser>): CloudBrowser {
  return {
    async visit({ url, proxyPort, beforeNavigation, signal }) {
      if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) throw new CloudBrowserRefusal("unavailable");
      const profile = await mkdtemp(join(root, "studio-trends-"));
      let browser: Browser | undefined;
      const closed = new AbortController();
      const navigationSignal = AbortSignal.any([signal, closed.signal]);
      const refuse = (cause: CloudBrowserRefusal) => closed.abort(cause);
      try {
        await chmod(profile, 0o700);
        navigationSignal.throwIfAborted();
        browser = await launch(cloudChromeOptions(proxyPort, profile, navigationSignal));
        const context = await browser.createBrowserContext({ downloadBehavior: { policy: "deny" } });
        const page = await context.newPage();
        await page.setJavaScriptEnabled(false);
        await page.setBypassServiceWorker(true);
        await page.setCacheEnabled(false);
        const cdp = await page.createCDPSession();
        const { frameTree } = await cdp.send("Page.getFrameTree");
        page.on("popup", () => refuse(new CloudBrowserRefusal("destination_not_allowed")));
        cdp.on("Fetch.requestPaused", event => {
          try {
            const mainDocument = event.resourceType === "Document" && event.frameId === frameTree.frame.id;
            if (!mainDocument || event.request.method !== "GET" || event.request.url !== url || event.redirectedRequestId) {
              return refuse(new CloudBrowserRefusal(mainDocument && requiresUser(event.request.url) ? "browser_access_required" : "destination_not_allowed"));
            }
            const denied = responseDenial(event, url);
            if (denied) return refuse(denied);
            // Stop before Chromium processes a redirect, media response or attachment body.
            const next = event.responseStatusCode === undefined ? "Fetch.continueRequest" : "Fetch.continueResponse";
            void cdp.send(next, { requestId: event.requestId }).catch(() => refuse(new CloudBrowserRefusal("unavailable")));
          } catch { refuse(new CloudBrowserRefusal("destination_not_allowed")); }
        });
        await cdp.send("Fetch.enable", { patterns: [
          { urlPattern: "*", requestStage: "Request" },
          { urlPattern: "*", requestStage: "Response" },
        ] });
        await beforeNavigation();
        navigationSignal.throwIfAborted();
        const response = await page.goto(url, { waitUntil: "load", timeout: NAVIGATION_MS });
        if (!response?.ok() || response.url() !== url) throw new CloudBrowserRefusal("destination_not_allowed");
        const accessPrompt = await page.evaluate(() => Boolean(document.querySelector(
          'input[type="password"], form[action*="/challenge"], form[action*="/checkpoint"], iframe[src*="captcha"]',
        )));
        navigationSignal.throwIfAborted();
        if (accessPrompt) throw new CloudBrowserRefusal("browser_access_required");
      } catch (error) {
        if (closed.signal.aborted) throw closed.signal.reason;
        throw error;
      } finally {
        // Puppeteer kills the Chromium process group on abort. No profile or debugging endpoint is reused.
        closed.abort();
        try { await browser?.close().catch(() => undefined); }
        finally { await rm(profile, { recursive: true, force: true, maxRetries: 3 }); }
      }
    },
  };
}

export function createRuntimeCloudChromium(): CloudBrowser {
  return {
    async visit(input) {
      const root = "/dev/shm";
      if (process.platform !== "linux" || (await statfs(root)).type !== TMPFS_MAGIC) throw new CloudBrowserRefusal("unavailable");
      const { default: puppeteer } = await import("puppeteer");
      await createCloudChromium(root, options => puppeteer.launch(options)).visit(input);
    },
  };
}
