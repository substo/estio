import { receiveLibraryReviewWithNotes } from "../../../lib/build/review-handshake";

import { prepare } from "./launch.fixture";
export { submitForm } from "./launch.fixture";

const lifetime = new AbortController();
const host = { signal: lifetime.signal, current: () => ({ account: "owner", session: "one", location: "alpha" }) };
const view = document.querySelector("main");
const id = view?.dataset.render;
const live = () => view?.isConnected && view.dataset.render === id;
for (const name of ["pagehide", "hashchange", "popstate"]) addEventListener(name, () => lifetime.abort());
document.addEventListener("freeze", () => lifetime.abort());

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
  function setup() {
    void prepare(document.querySelector<HTMLButtonElement>("#original")!, host, false);
    void prepare(document.querySelector<HTMLButtonElement>("#reserved")!, host, true);
  }
  if (document.readyState === "complete") setup();
  else addEventListener("load", setup, { once: true });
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
