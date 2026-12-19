import { receiveReservedLibraryReview } from "../../../lib/build/review-handshake";
import { prepare } from "./launch.fixture";

const lifetime = new AbortController();
const host = { signal: lifetime.signal, current: () => ({ account: "owner", session: "one", location: "alpha" }) };
const view = document.querySelector("main");
const id = view?.dataset.render;
const live = () => view?.isConnected && view.dataset.render === id;
for (const name of ["pagehide", "hashchange", "popstate"]) addEventListener(name, () => lifetime.abort());
document.addEventListener("freeze", () => lifetime.abort());

if (location.pathname === "/dearbuild") {
  function setup() {
    void prepare(document.querySelector<HTMLButtonElement>("#original")!, host, false);
    void prepare(document.querySelector<HTMLButtonElement>("#reserved")!, host, true);
  }
  if (document.readyState === "complete") setup();
  else addEventListener("load", setup, { once: true });
} else {
  new MutationObserver(() => { if (!live()) lifetime.abort(); }).observe(document, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["data-render"],
  });
  void receiveReservedLibraryReview({ ...host, current: () => live() ? host.current() : null }, id!, (_review, signal) => {
    if (!live() || signal.aborted) return;
    document.title = "Checked";
    signal.addEventListener("abort", () => { document.title = "Stopped"; });
  }).then(() => { if (document.title !== "Checked") document.title = "Denied"; });
}
