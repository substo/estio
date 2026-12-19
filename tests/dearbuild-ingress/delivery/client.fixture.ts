import { launchLibraryReview, receiveLibraryReviewWithNotes } from "../../../lib/build/review-handshake";

// The test bundle inserts these two seams into a private copy of review-handshake.ts.
const bytes = (data: Uint8Array) => Array.from(data, b => b.toString(16).padStart(2, "0")).join("");
const lifetime = new AbortController();
const host = { signal: lifetime.signal, current: () => ({ account: "owner", session: "one", location: "alpha" }) };
const view = document.querySelector("main");
const id = view?.dataset.render;
const live = () => view?.isConnected && view.dataset.render === id;
for (const name of ["pagehide", "hashchange", "popstate"]) addEventListener(name, () => lifetime.abort());
document.addEventListener("freeze", () => lifetime.abort());

let prepared: { seed: string; commitment: string } | undefined;
async function prepare() {
  const button = document.querySelector("button")!;
  const seed = bytes(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("form-v1:" + seed));
  prepared = { seed, commitment: bytes(new Uint8Array(digest)) };
  button.disabled = false;
  button.onclick = event => {
    if (!event.isTrusted) return;
    button.disabled = true;
    void launchLibraryReview(event, host);
  };
}

export function submitForm(library: string) {
  const item = prepared!;
  prepared = undefined;
  const target = crypto.randomUUID();
  const form = Object.assign(document.createElement("form"), { method: "POST", action: library, target, enctype: "text/plain" });
  form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "review", value: item.commitment }));
  document.body.append(form);
  form.submit();
  // Opening a blank first consumes Chrome's activation before form navigation.
  const tab = window.open("", target);
  form.remove();
  if (!tab || tab.location.href !== "about:blank" || tab.opener !== window) throw new Error("Popup unavailable");
  return { tab, seed: item.seed };
}

export async function collect(seed: string, signal: AbortSignal) {
  if (!live() || !id || !/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(seed)) throw new Error("Denied");
  const url = "https://estio.co/api/build/review";
  const response = await fetch(url, {
    method: "POST", cache: "no-store", mode: "same-origin", credentials: "same-origin", redirect: "error", signal,
    referrerPolicy: "same-origin", headers: { "X-DearBuild-Review-Action": "collect", "X-Studio-Tenant": "alpha" },
    body: id + ":" + seed,
  });
  if (response.status !== 200 || response.url !== url || response.redirected || !live() ||
      response.headers.get("cache-control") !== "private, no-store" ||
      response.headers.get("content-type") !== "text/plain") throw new Error("Denied");
  const reference = await response.text();
  if (!live() || signal.aborted || !/^[a-f0-9]{64}$/.test(reference)) throw new Error("Denied");
  return reference;
}

if (location.pathname === "/dearbuild") {
  if (document.readyState === "complete") void prepare();
  else addEventListener("load", () => void prepare(), { once: true });
} else {
  window.name = "";
  new MutationObserver(() => { if (!live()) lifetime.abort(); }).observe(document, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["data-render"],
  });
  void receiveLibraryReviewWithNotes(host, (_review, signal) => {
    if (!live() || signal.aborted) return;
    document.title = "Checked";
    signal.addEventListener("abort", () => { document.title = "Stopped"; });
  }).then(() => { if (document.title !== "Checked") document.title = "Denied"; });
}
