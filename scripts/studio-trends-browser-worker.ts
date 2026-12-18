import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { statfs } from "node:fs/promises";
import puppeteer from "puppeteer-core";
import { openBrowserBridge } from "../lib/studio/trends/devices/cloud-browser/interactive-bridge";
import { launchOwnerChromium, type OwnerBrowser } from "../lib/studio/trends/devices/cloud-browser/interactive-chromium";
import { readIpc, workerCommand, workerInit } from "../lib/studio/trends/devices/cloud-browser/interactive-ipc";
import { INTERACTIVE_HOME } from "../lib/studio/trends/devices/cloud-browser/interactive-protocol";

async function run() {
  const interfaces = Object.entries(networkInterfaces());
  if (!process.getuid?.() || !interfaces.length || interfaces.some(([name, addresses]) =>
    name !== "lo" || addresses?.some(address => !address.internal)) || (await statfs("/tmp")).type !== 0x01021994) {
    throw new Error("Isolation unavailable");
  }
  const stopped = new AbortController();
  const commands = readIpc(process.stdin, 8192);
  let browser: OwnerBrowser | undefined;
  let idle: NodeJS.Timeout | undefined;
  // EOF on the app's attached stdin ends the browser even when the app process dies.
  const stop = () => stopped.abort();
  process.stdin.once("end", stop);
  process.stdin.once("error", stop);
  process.once("SIGTERM", stop);
  const write = async (value: object) => new Promise<void>((resolve, reject) => {
    process.stdout.write(JSON.stringify(value) + "\n", error => error ? reject(error) : resolve());
  });

  try {
    const init = workerInit.parse((await commands.next()).value);
    const bridge = await openBrowserBridge(
      { host: "127.0.0.1", port: 0 },
      async () => connect({ path: "/relay/socks" }),
      stopped.signal,
    );
    if (!bridge.address || typeof bridge.address === "string") throw new Error("Missing bridge");
    browser = await launchOwnerChromium({
      ...init, url: INTERACTIVE_HOME[init.platform], proxyPort: bridge.address.port, signal: stopped.signal,
    }, "/tmp", options => puppeteer.launch({ ...options, executablePath: "/usr/bin/chromium" }));
    void browser.closed.then(stop);
    await write({ ready: true });

    for (;;) {
      idle = setTimeout(stop, 12_000);
      let abort!: () => void;
      const interrupted = new Promise<null>(resolve => {
        abort = () => resolve(null);
        stopped.signal.addEventListener("abort", abort, { once: true });
      });
      const next = await Promise.race([commands.next(), interrupted]).finally(() => {
        stopped.signal.removeEventListener("abort", abort);
        clearTimeout(idle);
      });
      if (!next || next.done || stopped.signal.aborted) break;
      const command = workerCommand.parse(next.value);
      if (command.action === "frame") await write({ frame: Buffer.from(await browser.frame()).toString("base64") });
      else if (command.action === "url") await write({ url: await browser.currentUrl() });
      else { await browser.input(command.input); await write({ applied: true }); }
    }
  } finally {
    clearTimeout(idle);
    stop();
    process.stdin.destroy();
    await browser?.close();
  }
}

void run().then(() => process.exit(0), () => process.exit(1));
