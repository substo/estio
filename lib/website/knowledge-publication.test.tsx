import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { WebsitePageView } from "@/components/website/page-view";
import { hostedPage } from "./hosted-content";

(globalThis as { React?: typeof React }).React = React;

function compile(file: string) {
  return ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
}

function load(file: string, imports: Record<string, unknown>) {
  const module: { exports: Record<string, (...args: any[]) => any> } = { exports: {} };
  vm.runInNewContext(compile(file), { module, exports: module.exports, URL, require: (name: string) => {
    if (!(name in imports)) throw new Error(`Unexpected import ${name}`);
    return imports[name];
  } });
  return module.exports;
}

test("both dynamic Website routes render only the approved public projection", async () => {
  const subjectId = "PRIVATE_SUBJECT_ID";
  const evidenceId = "PRIVATE_EVIDENCE_ID";
  const raw = {
    slug: "orchard", title: "Orchard hours", paragraphs: ["Six baskets only. <script>literal & safe</script>"],
    updatedAt: "2026-12-14T00:00:00Z", subjectId, evidenceId,
    source: "PRIVATE_SOURCE_TITLE", quote: "PRIVATE_QUOTE", excluded: "PRIVATE_UNSELECTED",
  };
  const calls: unknown[] = [];
  let active = true;
  const adapter = load("lib/website/knowledge-page.ts", {
    "server-only": {},
    "@/lib/studio/studio-db": { studioDb: { async call(fn: string, args: unknown) {
      assert.equal(fn, "studio_public_knowledge_website");
      calls.push(args);
      return active ? [raw] : [];
    } } },
  });
  const shared = {
    react: { cache: (fn: unknown) => fn },
    "react/jsx-runtime": await import("react/jsx-runtime"),
    "next/navigation": { notFound() { throw new Error("404"); } },
    "@/lib/db": { contentPage: { findFirst: async () => null } },
    "@/components/website/page-view": { WebsitePageView },
    "@/lib/website/knowledge-page": adapter,
  };
  const estio = load("app/(public-site)/[domain]/[slug]/page.tsx", {
    ...shared,
    "@/lib/public-data": { getSiteConfig: async () => ({ locationId: "estate", location: { name: "Estate" } }) },
    "next/headers": { headers: async () => new Headers({ host: "orchard.example.test" }) },
    "@/lib/auth/host-brand": await import("@/lib/auth/host-brand"),
  });
  const substo = load("app/(substo-site)/sites/[siteSlug]/[pageSlug]/page.tsx", {
    ...shared,
    "@/lib/substo-sites/request": { loadPublicWebsite: async () => ({ slug: "hosted-orchard", locationId: "brand" }) },
    "@/lib/substo-sites/service": { getWebsitePage: async () => null },
    "@/lib/website/hosted-content": { hostedPage },
  });
  for (const [route, params, expected] of [
    [estio, { domain: "orchard.example.test", slug: "orchard" }, { p_app: "estio", p_location: "estate", p_address: "orchard.example.test", p_slug: "orchard" }],
    [substo, { siteSlug: "hosted-orchard", pageSlug: "orchard" }, { p_app: "substo", p_location: "brand", p_address: "hosted-orchard", p_slug: "orchard" }],
  ] as const) {
    assert.equal(route.dynamic, "force-dynamic");
    const props = { params: Promise.resolve(params) };
    const metadata = await route.generateMetadata(props);
    const tree = await route.default(props);
    const markup = renderToStaticMarkup(tree);
    assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(-2))), [expected, expected]);
    assert.match(metadata.title, /Orchard hours/);
    assert.match(markup, /Six baskets only\. &lt;script&gt;literal &amp; safe&lt;\/script&gt;/);
    assert.doesNotMatch(markup, /<script|ld\+json/);
    assert.doesNotMatch(JSON.stringify({ metadata, props: tree.props }), /PRIVATE_/);
  }
  assert.deepEqual(await estio.generateMetadata({
    params: Promise.resolve({ domain: "other.example.test", slug: "orchard" }),
  }).then(JSON.stringify), "{}");
  assert.equal(calls.length, 4);
  active = false;
  await assert.rejects(() => substo.default({ params: Promise.resolve({ siteSlug: "hosted-orchard", pageSlug: "orchard" }) }), /404/);
  await assert.rejects(() => estio.default({ params: Promise.resolve({ domain: "orchard.example.test", slug: "orchard" }) }), /404/);
});

test("the shared Website Server Component does not send its configuration or evidence to Flight", () => {
  const renderer = spawnSync(process.execPath, ["--conditions=react-server", "-e", `
    const { readFileSync } = require("node:fs");
    const { runInNewContext } = require("node:vm");
    const { jsx } = require("react/jsx-runtime");
    const { renderToReadableStream, registerClientReference } = require("next/dist/compiled/react-server-dom-webpack/server.edge");
    const unexpected = registerClientReference(() => {}, "test/website-client", "Renderer");
    const unit = { exports: {} };
    const imports = {
      "react/jsx-runtime": { jsx, jsxs: require("react/jsx-runtime").jsxs },
      "@/app/(public-site)/_components/public-block-renderer": { PublicBlockRenderer: unexpected },
      "@/app/(public-site)/[domain]/_components/header-context": { SetHeaderStyle: unexpected }
    };
    runInNewContext(readFileSync(0, "utf8"), {
      exports: unit.exports,
      require: name => {
        if (!(name in imports)) throw Error("Unexpected import " + name);
        return imports[name];
      }
    });
    const page = { title: "Flight title", paragraphs: ["Approved Flight statement"], quote: "PRIVATE_FLIGHT_QUOTE" };
    const config = { marker: "PRIVATE_FLIGHT_CONFIG" };
    const element = jsx(unit.exports.WebsitePageView, { page, config });
    Promise.resolve(renderToReadableStream(element, {})).then(stream => new Response(stream).text()).then(text => process.stdout.write(text));
  `], {
    input: compile("components/website/page-view.tsx"),
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production" },
    timeout: 10_000,
  });
  assert.equal(renderer.status, 0, renderer.stderr || renderer.error?.message);
  assert.match(renderer.stdout, /Flight title/);
  assert.match(renderer.stdout, /Approved Flight statement/);
  assert.doesNotMatch(renderer.stdout, /PRIVATE_FLIGHT|test\/website-client/);
});
