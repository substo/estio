import { validCodeLookup } from "../lib/studio/knowledge-code-policy";

async function main() {
  const route = process.argv[2];
  if (!route || !validCodeLookup(route)) throw new Error("Usage: npx tsx scripts/knowledge-context.ts <route-or-feature>");
  const session = process.env.STUDIO_KNOWLEDGE_SESSION;
  if (!session) throw new Error("Set STUDIO_KNOWLEDGE_SESSION to the Cookie header from your signed-in Studio session.");
  const origin = new URL(process.env.STUDIO_KNOWLEDGE_ORIGIN ?? "https://substo.com");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (origin.username || origin.password || (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) {
    throw new Error("Use an HTTPS Studio origin or local development URL.");
  }
  const url = new URL("/api/studio/knowledge/context", origin);
  url.searchParams.set("route", route);
  const result = await fetch(url, { headers: { Cookie: session }, redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!result.ok || !result.headers.get("content-type")?.startsWith("text/plain")) {
    throw new Error(`Studio context is unavailable (HTTP ${result.status}). Check the session and selected Location.`);
  }
  process.stdout.write((await result.text()) + "\n");
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Studio context is unavailable.");
  process.exitCode = 1;
});
