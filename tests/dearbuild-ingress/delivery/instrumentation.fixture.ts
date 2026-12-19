// Exclusion only. This sees the local HTTP hop, never the original public wire.
const apiFields = new Set([
  "host", "origin", "referer", "cookie", "connection", "accept", "accept-language", "accept-encoding",
  "user-agent", "priority", "cache-control", "pragma", "content-type", "content-length",
  "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site",
  "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-studio-tenant", "x-dearbuild-review-action",
  "x-dearbuild-review-proof", "x-dearbuild-review-launch", "x-dearbuild-review-document",
  "fixture-republished", "fixture-generation",
]);

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { channel } = await import("node:diagnostics_channel");
    const { local, scope } = await import("./store.fixture");
    channel("http.server.request.start").subscribe(message => {
      local.enterWith(null);
      const { request: req, response } = message as {
        request: import("node:http").IncomingMessage; response: import("node:http").ServerResponse;
      };
      const api = req.url === "/api/build/review";
      if (req.method !== "POST" || (!api && req.url !== "/studio/library")) return;
      const fields = new Headers();
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const field = req.rawHeaders[i].toLowerCase();
        if (fields.has(field) || /^(rsc|xfixture|xmiddleware|xnext|next|xclerk|purpose|secpurpose)/.test(field.replace(/[^a-z]/g, ""))) return;
        if (api && !apiFields.has(field)) return;
        fields.set(field, req.rawHeaders[i + 1]);
      }
      const observation = { path: req.url!, scope: scope(fields) };
      response.once("close", () => { observation.path = ""; });
      local.enterWith(observation);
    });
  }
}
