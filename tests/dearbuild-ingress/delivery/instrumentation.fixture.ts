// Exclusion only. This sees the local HTTP hop, never the original public wire.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { channel } = await import("node:diagnostics_channel");
    const { local } = await import("./store.fixture");
    channel("http.server.request.start").subscribe(message => {
      local.enterWith(null);
      const { request: req, response } = message as {
        request: import("node:http").IncomingMessage; response: import("node:http").ServerResponse;
      };
      if (req.method !== "POST" || req.url !== "/studio/library") return;
      const seen = new Set<string>();
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const field = req.rawHeaders[i].toLowerCase();
        if (seen.has(field) || /^(rsc|xfixture|xmiddleware|xnext|next|xclerk|purpose|secpurpose)/.test(field.replace(/[^a-z]/g, ""))) return;
        seen.add(field);
      }
      const observation = { candidate: true };
      response.once("close", () => { observation.candidate = false; });
      local.enterWith(observation);
    });
  }
}
