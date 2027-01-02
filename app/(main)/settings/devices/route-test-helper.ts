import assert from "node:assert/strict";
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

export function loadRoute<Props>(url: URL, dependencies: Record<string, unknown>, exportName = "default") {
  const module: { exports: Record<string, (props: Props) => Promise<ReactNode>> } = { exports: {} };
  const source = ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  runInNewContext(source, {
    exports: module.exports,
    require(name: string) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected route dependency: ${name}`);
      return dependencies[name];
    },
  });
  assert.ok(module.exports[exportName]);
  return module.exports[exportName];
}
