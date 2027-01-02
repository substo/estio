import "next/dist/server/node-environment-baseline";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { adapter, type AdapterOptions } from "next/dist/server/web/adapter";

// The Next adapter parses Location after middleware returns. Calling the handler alone misses that step.
test("compiled Settings middleware reaches authentication directly with or without extra query parameters", async () => {
  const fixtures: Record<string, string> = {
    "@clerk/nextjs/server": `
      export const createRouteMatcher = () => () => true;
      export const clerkMiddleware = handler => req => handler(Object.assign(
        async () => ({userId: "fixture"}), {protect: async () => {}}), req);`,
    "@/lib/access/store": "export const accessResult = async () => 'granted';",
    "@/lib/auth/clerk-runtime": "export const getClerkBrandKeys = () => ({}), getSubstoClerkConfigConflicts = () => [], hasClerkEncryptionKey = () => true;",
    "@/lib/studio/config": "export const hasStudioDatabaseConfig = () => true;",
  };
  const bundle = await build({
    entryPoints: ["middleware.ts"], platform: "node", format: "cjs", bundle: true, write: false,
    external: ["next", "@clerk/*"],
    plugins: [{ name: "test-auth", setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: fixtures[path] }));
    } }],
  });
  const compiled = { exports: {} as { default: AdapterOptions["handler"] } };
  new Function("module", "require", bundle.outputFiles[0].text)(compiled, createRequire(import.meta.url));
  const previous = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "substo.com";
  try {
    for (const host of ["estio.co", "substo.com"]) {
      const detail = "/settings/connections/google";
      const paths = ["/settings", "/settings?from=crm", "/settings?from=studio", "/settings/connections", "/settings/connections/social?trends=shared", "/settings/connections/openai", "/settings/connections/gemini", "/settings/devices", "/settings/devices/computer", "/settings/devices/mobile", detail];
      for (const path of paths) {
        const { response, waitUntil } = await adapter({
          handler: compiled.exports.default, page: "/middleware",
          request: { url: `https://${host}${path}`, headers: { host }, method: "GET", signal: new AbortController().signal },
        });
        await waitUntil;
        if (path === detail && host === "substo.com") {
          assert.equal(response.status, 404);
          continue;
        }
        assert.equal(response.status, 200, host + path);
        assert.equal(response.headers.get("x-middleware-next"), "1");
        assert.equal(response.headers.has("location"), false);
        assert.equal(response.headers.has("x-middleware-rewrite"), false);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.SUBSTO_APP_HOSTS;
    else process.env.SUBSTO_APP_HOSTS = previous;
  }
});
