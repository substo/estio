import { prepareReservedLibraryReview, receiveReservedLibraryReview, type LibraryReview } from "../../../lib/build/review-handshake";
import { host } from "./reserved-host.fixture";

declare global {
  interface Window {
    session?: LibraryReview;
  }
}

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
  void receiveReservedLibraryReview(host, id, function (review, signal) {
    if (arguments.length !== 2) throw new Error("Unexpected session capability");
    window.session = review;
    document.title = "Checked";
    signal.addEventListener("abort", () => { document.title = "Stopped"; });
  }, paused => { document.title = paused ? "Paused" : "Checked"; })
    .then(() => { if (!window.session) document.title = "Denied"; });
}
