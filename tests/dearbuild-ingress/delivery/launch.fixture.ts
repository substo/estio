import { launchLibraryReviewForm, prepareReservedLibraryReview, type ReviewHost } from "../../../lib/build/review-handshake";

// Keep the earlier form-first comparison local to this experiment.
async function original(host: ReviewHost) {
  const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  let seed = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("form-v1:" + seed));
  const value = hex(new Uint8Array(digest));
  return {
    cancel: () => { seed = ""; },
    launch: (event: MouseEvent) => launchLibraryReviewForm(event, host, {
      signal: host.signal,
      async open() {
        const target = crypto.randomUUID();
        const form = Object.assign(document.createElement("form"), {
          method: "POST", action: "https://estio.co/studio/library", target, enctype: "text/plain",
        });
        form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "review", value }));
        document.body.append(form);
        try { form.submit(); } finally { form.remove(); }
        const tab = window.open("", target);
        if (!tab || tab.location.href !== "about:blank" || tab.opener !== window) throw new Error("Popup unavailable");
        return { tab, target };
      },
      transfer(port) { port.postMessage(seed); seed = ""; },
    }),
  };
}

export async function prepare(button: HTMLButtonElement, host: ReviewHost, reserved: boolean) {
  const attempt = await (reserved ? prepareReservedLibraryReview(host) : original(host));
  if (!attempt || host.signal.aborted || !button.isConnected) return;
  const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
  button.onclick = event => {
    if (!event.isTrusted || button.disabled) return;
    const result = attempt.launch(event);
    button.disabled = true;
    button.onclick = null;
    if (reserved) {
      cancel.hidden = false;
      cancel.onclick = attempt.cancel;
    }
    void result.then(sent => {
      button.dataset.outcome = sent ? "sent" : "stopped";
      if (reserved) {
        cancel.hidden = true;
        cancel.onclick = null;
        void prepare(button, host, reserved);
      }
    });
  };
  button.disabled = false;
}
