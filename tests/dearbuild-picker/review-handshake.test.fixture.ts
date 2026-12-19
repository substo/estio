import { launchLibraryReview, receiveLibraryReview, type LibraryReview } from "../../lib/build/review-handshake";

const controller = new AbortController();
const state = {
  identity: { account: "test-account", session: "test-session", location: "private-location" },
  signedIn: true, stopped: false, finished: false, sent: false, ready: 0,
  review: null as LibraryReview | null,
  invalidate: () => controller.abort(),
  requests: 0, private: true,
};
declare global { interface Window { reviewFixture: typeof state } }
window.reviewFixture = state;
window.dispatchEvent(new Event("fixture"));
const host = { current: () => state.signedIn ? state.identity : null, signal: controller.signal };
const send = window.fetch;
window.fetch = (input, init) => {
  state.requests++;
  state.private &&= input === "https://estio.co/api/build/review" && init?.method === "POST" &&
    init.mode === "same-origin" && init.credentials === "same-origin" && init.redirect === "error" &&
    init.cache === "no-store" && init.referrerPolicy === "same-origin" &&
    [...new Headers(init.headers).keys()].every(key =>
      ["content-type", "x-studio-tenant", "x-dearbuild-review-action", "x-dearbuild-review-proof",
        "x-dearbuild-review-launch"].includes(key));
  return send(input, init);
};

document.querySelector("button")!.addEventListener("click", async event => {
  state.sent = await launchLibraryReview(event, host);
  state.finished = true;
});

if (location.pathname.startsWith("/studio/library")) {
  void receiveLibraryReview(host, (review, signal) => {
    state.ready++;
    state.review = review;
    signal.addEventListener("abort", () => { state.stopped = true; });
  }).finally(() => { state.finished = true; });
}
