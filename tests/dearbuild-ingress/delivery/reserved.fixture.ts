import { prepareReservedLibraryReview, receiveReservedLibraryReview, type LibraryReview } from "../../../lib/build/review-handshake";

declare global {
  interface Window {
    session?: LibraryReview;
    revalidate(pending: boolean): void;
    revoke(): void;
  }
}

const controller = new AbortController();
const changes = new EventTarget();
let pending = false;
window.revalidate = value => { pending = value; changes.dispatchEvent(new Event("change")); };
window.revoke = () => controller.abort();
const host = {
  current: () => ({ account: "clerk", session: "private-session", location: "private-location" }),
  signal: controller.signal, revalidation: { changes, pending: () => pending },
};

if (location.pathname === "/dearbuild") {
  const button = document.querySelector("button")!;
  void prepareReservedLibraryReview(host).then(attempt => {
    if (!attempt) return;
    button.onclick = event => {
      void attempt.launch(event).then(sent => { document.title = sent ? "Sent" : "Stopped"; });
    };
    document.querySelector<HTMLButtonElement>("#cancel")!.onclick = attempt.cancel;
    button.disabled = false;
  });
} else {
  const id = document.querySelector("main")!.dataset.render!;
  void receiveReservedLibraryReview(host, id, (review, signal) => {
    window.session = review;
    document.title = "Checked";
    signal.addEventListener("abort", () => { document.title = "Stopped"; });
  }, paused => { document.title = paused ? "Paused" : "Checked"; })
    .then(() => { if (!window.session) document.title = "Denied"; });
}
