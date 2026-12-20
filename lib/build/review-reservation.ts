// Browser transport only. No page entry, installed listeners or storage on import.
export const endpoint = "https://estio.co/api/build/review";
export const library = "https://estio.co/studio/library";
export const launchHeader = "X-DearBuild-Review-Launch";
export const documentHeader = "X-DearBuild-Review-Document";
export const proofFormat = /^[a-f0-9]{64}$/;
export const reservedSelector = /^[89a-f][a-f0-9]{31}$/;

export function requireValid(value: unknown): asserts value {
  if (!value) throw new Error("Review unavailable");
}

export function send(headers: Headers, body: string, signal: AbortSignal, keepalive = false) {
  return fetch(endpoint, {
    method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error",
    referrerPolicy: "same-origin", cache: "no-store", headers, signal, body, keepalive,
  });
}

export function privateResponse(response: Response) {
  const cache = response.headers.get("cache-control")?.toLowerCase().split(/\s*,\s*/).sort();
  return cache?.join() === "no-store,private" && !response.headers.has(documentHeader);
}

function plain(action: "begin" | "cancel" | "collect", tenant: string, body: string, signal: AbortSignal) {
  return send(new Headers({
    "Content-Type": "text/plain;charset=UTF-8", "X-Studio-Tenant": tenant, "X-DearBuild-Review-Action": action,
  }), body, signal, action === "cancel");
}

export function verifyReservedHeaders(h: Headers, issue: boolean) {
  for (const name of h.keys()) {
    if (/^x(?:dearbuild|studiotenant)/.test(name.replace(/[^a-z0-9]/g, ""))) {
      requireValid(issue && name === launchHeader.toLowerCase());
    }
  }
  requireValid(h.get("referrer-policy") === "no-referrer" && !h.has("location") && !h.has("set-cookie"));
}

// Chrome can expose an empty stream on 204. Bound decoded bytes even without Content-Length.
export async function reservedResponse(response: Response, kind: "empty" | "issue" | "collect", verify: () => void) {
  const reader = response.body?.getReader();
  const length = kind === "collect" ? 64 : 0;
  const bytes = new Uint8Array(length);
  try {
    verify();
    const h = response.headers;
    const selector = h.get(launchHeader);
    verifyReservedHeaders(h, kind === "issue");
    requireValid(response.url === endpoint && !response.redirected && privateResponse(response) &&
      (!h.has("content-length") || h.get("content-length") === String(length)) &&
      (kind === "issue" ? selector && reservedSelector.test(selector) : selector === null) &&
      (kind === "collect" ? response.status === 200 && h.get("content-type") === "text/plain"
        : response.status === 204 && !h.has("content-type")));
    let offset = 0;
    while (reader) {
      const part = await reader.read();
      verify();
      if (part.done) break;
      requireValid(part.value.length <= length - offset);
      bytes.set(part.value, offset);
      offset += part.value.length;
    }
    requireValid(offset === length);
    if (kind !== "collect") return selector ?? undefined;
    const reference = String.fromCharCode(...bytes);
    requireValid(proofFormat.test(reference));
    return reference;
  } finally {
    bytes.fill(0);
    void reader?.cancel().catch(() => {});
  }
}

type Active = { verify(): void; signal: AbortSignal; stop(): void };

export async function collect(active: Active, tenant: string, id: string, delivery: MessageEvent) {
  requireValid(!delivery.ports.length && typeof delivery.data === "string" && proofFormat.test(delivery.data));
  const result = await plain("collect", tenant, id + ":" + delivery.data, active.signal);
  return reservedResponse(result, "collect", active.verify);
}

function submit(target: string, commitment: string) {
  const form = Object.assign(document.createElement("form"), { method: "POST", action: library, target, enctype: "text/plain" });
  form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "reserved", value: commitment }));
  document.body.append(form);
  try { form.submit(); } finally { form.remove(); }
}

export async function reserveBlank(active: Active, tenant: string, commitment: string, cancel: () => void) {
  const target = crypto.randomUUID();
  const tab = window.open("", "_blank");
  requireValid(tab && tab !== window && !tab.closed && tab.top === tab && tab.opener === window &&
    tab.location.href === "about:blank" && !tab.name && tab.history.length === 0);
  const blank = tab.document;
  tab.name = target;
  const navigation = (tab as Window & { navigation?: EventTarget }).navigation;
  const waiting = new AbortController();
  const options = { signal: waiting.signal };
  const deadline = Date.now() + 4000, elapsed = performance.now() + 4000;
  const observer = new MutationObserver(active.stop);
  observer.observe(blank, { subtree: true, childList: true, attributes: true, characterData: true });
  const pristine = () => !tab.closed && tab.top === tab && tab.opener === window && tab.document === blank &&
    blank.defaultView === tab && tab.location.href === "about:blank" && tab.name === target &&
    tab.history.length === 0 && !blank.body.hasChildNodes() && !blank.head.hasChildNodes();
  function verify() {
    active.verify();
    requireValid(navigation && Date.now() < deadline && performance.now() < elapsed &&
      pristine() && !observer.takeRecords().length);
  }
  for (const host of [window, tab]) {
    host.addEventListener("keydown", event => { if (event.key === "Escape") active.stop(); }, options);
  }
  for (const event of ["pagehide", "hashchange", "popstate"]) tab.addEventListener(event, active.stop, options);
  for (const event of ["navigate", "currententrychange"]) navigation?.addEventListener(event, active.stop, options);
  const timeout = window.setTimeout(active.stop, 4000);
  const poll = window.setInterval(() => { try { verify(); } catch { active.stop(); } }, 100);
  let submitted = false;
  try {
    verify();
    const body = "library-v1:" + commitment;
    active.signal.addEventListener("abort", cancel, { once: true });
    const response = await plain("begin", tenant, body, active.signal);
    await reservedResponse(response, "empty", verify);
    verify();
    waiting.abort();
    observer.disconnect();
    submit(target, commitment);
    submitted = true;
    return { tab, target };
  } finally {
    clearTimeout(timeout);
    clearInterval(poll);
    waiting.abort();
    observer.disconnect();
    if (!submitted) {
      try { if (pristine()) tab.close(); } catch { /* Leave a replaced document alone. */ }
    }
  }
}

export async function cancelReservation(tenant: string, commitment: string) {
  const signal = AbortSignal.timeout(4000);
  const result = await plain("cancel", tenant, "library-v1:" + commitment, signal);
  await reservedResponse(result, "empty", () => signal.throwIfAborted());
}
