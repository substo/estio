export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { channel } = await import("node:diagnostics_channel");
    const { observeReviewIngress } = await import("@/lib/auth/review-ingress");
    channel("http.server.request.start").subscribe(message => {
      const { request, response } = message as {
        request: import("node:http").IncomingMessage;
        response: import("node:http").ServerResponse;
      };
      // Simulate an independent hop only in the isolated fixture process.
      const source = process.env.FIXTURE_SOURCE;
      observeReviewIngress(request, response, source === "direct"
        ? req => "GET https://estio.co" + req.url
        : source === "query-lost" ? req => "GET https://estio.co" + req.url + "?" : undefined);
    });
  }
}
