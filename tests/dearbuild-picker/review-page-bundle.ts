import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";

const origin = "https://estio.co";
const mock: Record<string, string> = {
  "@clerk/nextjs": "export const useAuth = () => window.auth, useClerk = () => window.clerk;",
  "next/link": `import { createElement, forwardRef } from "react";
    export default forwardRef(({ href, prefetch, ...props }, ref) => createElement("a", { ...props, href, ref }));`,
  "next/navigation": "export const useRouter = () => ({});",
  "../(tenant)/library/item-actions": `const deny = () => { throw new Error("Unexpected item action"); };
    export { deny as archiveLibraryItemAction, deny as deleteLibraryItemAction, deny as previewLibraryDeleteAction };`,
  "./video-destination-actions": "export function findVideoDestinations() { throw new Error('Unexpected lookup'); }",
  "./knowledge-erasure-control": "export function KnowledgeErasureControl() { return null; }",
};

export async function bundleFiles(withSource: boolean, entryPoints: Record<string, string> = { main: "tests/dearbuild-picker/review-page-entry.test.fixture.tsx" }) {
  const files = new Map<string, string>();
  const bundle = await build({
    entryPoints,
    format: "esm", splitting: true, outdir: "out", bundle: true, write: false, platform: "browser", jsx: "automatic",
    define: { "process.env": "{}", "process.env.NODE_ENV": '"development"' },
    plugins: [{
      name: "offline",
      setup(plugin) {
        if (withSource) plugin.onResolve({ filter: /^\.\/library-evidence$/ }, () =>
          ({ path: resolve("tests/dearbuild-picker/review-page-picker.test.fixture.ts") }));
        plugin.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(mock, path) ? { path, namespace: "offline" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "offline" }, ({ path }) => ({ contents: mock[path], resolveDir: process.cwd() }));
      },
    }],
  });
  for (const file of bundle.outputFiles) files.set(origin + "/" + basename(file.path), file.text);
  return files;
}

export async function pageStyles() {
  const config = loadConfig(resolve("tailwind.config.ts"));
  config.content = ["app/(main)/{_review,dearbuild}/*.tsx", "app/(main)/studio/_components/library-*.tsx", "components/form/*.tsx", "components/dearbuild/*.tsx"];
  const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  return globals.css + await readFile("components/form/tokens.css", "utf8") + await readFile("components/form/form.css", "utf8");
}
