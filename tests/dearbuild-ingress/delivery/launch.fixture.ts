import { launchLibraryReview, type ReviewHost } from "../../../lib/build/review-handshake";

const endpoint = "https://estio.co/api/build/review";
const workspace = "https://estio.co/dearbuild";
const bytes = (data: Uint8Array) => Array.from(data, b => b.toString(16).padStart(2, "0")).join("");
type Prepared = { reserved: boolean; seed: string; commitment: string };
let prepared: Prepared | undefined;

export async function prepare(button: HTMLButtonElement, host: ReviewHost, reserved: boolean) {
  const seed = bytes(crypto.getRandomValues(new Uint8Array(32)));
  const domain = reserved ? "library-v1:" : "form-v1:";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(domain + seed));
  const commitment = bytes(new Uint8Array(digest));
  if (host.signal.aborted || !button.isConnected) return;
  button.onclick = event => {
    if (!event.isTrusted || button.disabled) return;
    button.disabled = true;
    button.onclick = null;
    prepared = { reserved, seed, commitment };
    // launchLibraryReview checks trusted native activation and consumes the
    // prepared item synchronously before its first wait.
    const result = launchLibraryReview(event, host);
    prepared = undefined;
    void result.then(sent => {
      button.dataset.outcome = sent ? "sent" : "stopped";
      if (reserved) void prepare(button, host, reserved);
    });
  };
  button.disabled = false;
}

function post(library: string, target: string, item: Prepared) {
  const form = Object.assign(document.createElement("form"), { method: "POST", action: library, target, enctype: "text/plain" });
  const name = item.reserved ? "reserved" : "review";
  form.append(Object.assign(document.createElement("input"), { type: "hidden", name, value: item.commitment }));
  document.body.append(form);
  try { form.submit(); } finally { form.remove(); }
}

function request(action: "begin" | "cancel", commitment: string, signal?: AbortSignal) {
  return fetch(endpoint, {
    method: "POST", cache: "no-store", mode: "same-origin", credentials: "same-origin", redirect: "error", signal,
    keepalive: action === "cancel", referrerPolicy: "same-origin",
    headers: { "X-DearBuild-Review-Action": action, "X-Studio-Tenant": "alpha" },
    body: "library-v1:" + commitment,
  });
}

type Active = { verify(): void; signal: AbortSignal; stop(): void };
export async function submitForm(library: string, active: Active) {
  const item = prepared!;
  const target = crypto.randomUUID();
  if (!item.reserved) {
    // Preserve the original pointer protocol, including form-first ordering.
    post(library, target, item);
    const tab = window.open("", target);
    if (!tab || tab.location.href !== "about:blank" || tab.opener !== window) throw new Error("Popup unavailable");
    return { tab, seed: item.seed };
  }

  // Never look up a pre-existing named context. Name only our new blank.
  const owner = document;
  const tab = window.open("", "_blank");
  if (!tab || tab === window || tab.closed || tab.top !== tab || tab.opener !== window ||
      tab.location.href !== "about:blank" || tab.name || tab.history.length !== 0) throw new Error("Popup unavailable");
  const blank = tab.document;
  const navigation = (tab as Window & { navigation?: EventTarget }).navigation;
  tab.name = target;
  const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
  const waiting = new AbortController();
  const options = { signal: waiting.signal };
  cancel.hidden = false;
  cancel.addEventListener("click", active.stop, options);
  for (const host of [window, tab]) {
    host.addEventListener("keydown", event => { if (event.key === "Escape") active.stop(); }, options);
  }
  for (const event of ["pagehide", "hashchange", "popstate"]) tab.addEventListener(event, active.stop, options);
  for (const event of ["navigate", "currententrychange"]) navigation?.addEventListener(event, active.stop, options);
  const deadline = performance.now() + 4000;
  const timeout = window.setTimeout(active.stop, 4000);
  const poll = window.setInterval(() => { if (tab.closed) active.stop(); }, 100);
  const pristine = () => !tab.closed && tab.top === tab && tab.opener === window && tab.document === blank &&
    blank.defaultView === tab && tab.location.href === "about:blank" && tab.name === target &&
    tab.history.length === 0 && !blank.body.hasChildNodes() && !blank.head.hasChildNodes();
  function verify() {
    active.verify();
    if (performance.now() >= deadline || !navigation || window.document !== owner || window.location.href !== workspace || !pristine()) throw new Error("Changed");
  }
  let submitted = false;
  try {
    verify();
    const response = await request("begin", item.commitment, active.signal);
    verify();
    if (response.status !== 204 || response.url !== endpoint || response.redirected || (await response.arrayBuffer()).byteLength !== 0 ||
        response.headers.get("cache-control") !== "private, no-store" ||
        response.headers.has("x-dearbuild-review-launch") || response.headers.has("x-dearbuild-review-document")) {
      throw new Error("Denied");
    }
    verify();
    waiting.abort(); // Only now allow our own form navigation.
    post(library, target, item);
    submitted = true;
    return { tab, seed: item.seed };
  } finally {
    clearTimeout(timeout);
    clearInterval(poll);
    waiting.abort();
    cancel.hidden = true;
    if (!submitted) {
      void request("cancel", item.commitment).catch(() => {});
      try { if (pristine()) tab.close(); } catch { /* No control over a replaced document. */ }
    }
  }
}
