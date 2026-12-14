import { createHash } from "node:crypto";
import ts from "typescript";
import { anchorTag, codeFeatureArea, featureKey, nextRoute, type CodeFeature } from "../knowledge-code-policy";
import { redactConversation } from "./knowledge-conversation-redaction";

/** Pure code-map builder: file contents in, features out. No Git, no model, no network. */
export interface SourceFile { path: string; blob: string; text: string }
interface Export { name: string; params: string; returns?: string; from: number; to: number; kind: "function" | "action" | "handler" | "component" | "class" | "const"; async: boolean }
interface FileInfo {
  path: string; blob: string; lineCount: number; imports: Array<{ spec: string; names: string[] }>; useServer: boolean; exports: Export[];
  env: Set<string>; calls: Set<string>; sqlNames: Set<string>; jobs: Set<string>; apis: Set<string>; ai: Set<string>; literals: Set<string>;
  open: Array<{ line: number; text: string }>;
  operations: Map<string, number>; settings: Set<string>;
}
export interface SqlDefinition { name: string; kind: "table" | "function"; path: string; blob: string; line: number }
export interface CodeMap {
  features: Map<string, MapFeature>; files: Map<string, FileInfo>; sql: Map<string, SqlDefinition>;
  /** Paths each feature's anchors cover, to map commits to features. */
  fileFeatures: Map<string, string[]>; stats: { pages: number; apiRoutes: number; functions: number; files: number };
}
export type MapFeature = Omit<CodeFeature, "history" | "digest">;

const EXCLUDED = /(?:^|\/)(?:node_modules|\.next|coverage|dist|build|\.git|\.vercel|playwright-report)\//;
const SENSITIVE = /(?:^|\/)\.env|\.(?:pem|key|p12|pfx|sqlite|kdbx)$|id_rsa|(?:^|\/)(?:credentials?|secrets?)(?:[._/-]|$)|(?:^|\/)\.npmrc$|(?:^|\/)package-lock\.json$|(?:^|\/)(?:pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$|(?:^|[\/_-])(?:credentials?|secrets?)[_.-][^/]*$|id_ed25519/i;
export const isCodeSourcePath = (path: string) =>
  /\.(?:tsx?|mts|sql)$/.test(path) && !path.endsWith(".d.ts") && !EXCLUDED.test(path) && !SENSITIVE.test(path) &&
  /^(?:app|lib|components|scripts|prisma\/migrations|studio|hooks|middleware|actions|src)\b/.test(path);

const RESOLVE = [".ts", ".tsx", "/index.ts", "/index.tsx", ".mts", ".js", ".jsx", ".mjs", "/index.js", ""];
const normalize = (path: string) => {
  const out: string[] = [];
  for (const part of path.split("/")) { if (part === "..") out.pop(); else if (part && part !== ".") out.push(part); }
  return out.join("/");
};
const dirname = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

function resolveImport(from: string, spec: string, present: (path: string) => boolean) {
  if (spec.startsWith(".") && spec.split("/").reduce((depth, part) => depth < 0 || part === ".." ? depth - 1 : part === "." || !part ? depth : depth + 1,
    from.split("/").length - 1) < 0) return null;
  const base = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? normalize(`${dirname(from)}/${spec}`) : null;
  if (base === null) return null;
  return RESOLVE.map(suffix => base + suffix).find(present) ?? null;
}

export function projectImports(file: SourceFile, present: (path: string) => boolean) {
  return [...new Set(parseTs(file).imports.flatMap(({ spec }) => {
    const target = resolveImport(file.path, spec, present);
    return target ? [target] : [];
  }))];
}
const compact = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function parseTs(file: SourceFile): FileInfo {
  const kind = file.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, false, kind);
  const info: FileInfo = { path: file.path, blob: file.blob, lineCount: source.getLineStarts().length, imports: [], useServer: false, exports: [], env: new Set(), calls: new Set(),
    sqlNames: new Set(), jobs: new Set(), apis: new Set(), ai: new Set(), literals: new Set(), open: [], operations: new Map(), settings: new Set() };
  const line = (pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;
  const first = source.statements[0];
  info.useServer = Boolean(first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server");
  const exported = (node: ts.Node) => ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
  const isAsync = (node: ts.Node) => ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword));
  const bindingName = (node: ts.BindingName): string => {
    if (ts.isIdentifier(node)) return node.text;
    const elements = node.elements.map(element => ts.isOmittedExpression(element) ? "" :
      (element.dotDotDotToken ? "..." : "") + (element.propertyName ? element.propertyName.getText(source) + ": " : "") + bindingName(element.name));
    return ts.isObjectBindingPattern(node) ? `{${elements.join(", ")}}` : `[${elements.join(", ")}]`;
  };
  const cleanSignature = (value: string, limit: number) => compact(redactConversation(value).text, limit);
  const signature = (fn: ts.SignatureDeclarationBase) => ({ params: cleanSignature(fn.parameters.map(p => (p.dotDotDotToken ? "..." : "") + bindingName(p.name) + (p.questionToken || p.initializer ? "?" : "") + (p.type ? ": " + p.type.getText(source) : "")).join(", "), 240), returns: fn.type ? cleanSignature(fn.type.getText(source), 120) : undefined });
  const classify = (name: string, fnAsync: boolean): Export["kind"] =>
    /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(name) && /(?:^|\/)route\.ts$/.test(file.path) ? "handler"
      : info.useServer && fnAsync ? "action" : file.path.endsWith(".tsx") && /^[A-Z]/.test(name) ? "component" : "function";
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const names: string[] = [];
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) names.push((element.propertyName ?? element.name).text);
      info.imports.push({ spec: statement.moduleSpecifier.text, names });
    } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      info.imports.push({ spec: statement.moduleSpecifier.text, names: [] });
    }
    if (ts.isFunctionDeclaration(statement) && exported(statement)) {
      const name = statement.name?.text ?? "default";
      const { params, returns } = signature(statement);
      info.exports.push({ name, params, returns, from: line(statement.getStart(source)), to: line(statement.end), kind: classify(name, isAsync(statement)), async: isAsync(statement) });
    } else if (ts.isVariableStatement(statement) && exported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const init = declaration.initializer;
        const fn = init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? init : null;
        const name = declaration.name.text;
        const { params, returns } = fn ? signature(fn) : { params: "", returns: declaration.type ? cleanSignature(declaration.type.getText(source), 120) : undefined };
        info.exports.push({ name, params, returns, from: line(declaration.getStart(source)), to: line(declaration.end),
          kind: fn ? classify(name, isAsync(fn)) : "const", async: Boolean(fn && isAsync(fn)) });
      }
    } else if (ts.isClassDeclaration(statement) && exported(statement)) {
      info.exports.push({ name: statement.name?.text ?? "default", params: "", from: line(statement.getStart(source)), to: line(statement.end), kind: "class", async: false });
    } else if (ts.isExportAssignment(statement)) {
      const e = statement.expression;
      const fn = ts.isArrowFunction(e) || ts.isFunctionExpression(e) ? e : null;
      const { params, returns } = fn ? signature(fn) : { params: "", returns: undefined };
      info.exports.push({ name: "default", params, returns, from: line(statement.getStart(source)), to: line(statement.end), kind: fn ? classify("default", isAsync(fn)) : "const", async: Boolean(fn && isAsync(fn)) });
    }
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) info.imports.push({ spec: node.arguments[0].text, names: [] });
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      if (/^(?:get|list|read|load|save|create|update|delete|resolve|enqueue|request|revalidate|require|assert|use)[A-Z][\w]{2,79}$/.test(name)) {
        if (!info.operations.has(name)) info.operations.set(name, line(node.getStart(source)));
      }
      if (/^(?:get|read|load|save|update|write|set).*Setting/.test(name)) {
        for (const arg of node.arguments) if (ts.isStringLiteralLike(arg) && /^[a-zA-Z][\w.-]{2,80}$/.test(arg.text) && arg.text.includes(".")) info.settings.add(arg.text);
      }
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "call" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && /^studio_[a-z0-9_]+$/.test(node.arguments[0].text)) info.calls.add(node.arguments[0].text);
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const text = ts.isTemplateExpression(node) ? node.head.text : node.text;
      if (/^[a-z][a-z0-9_]{3,40}$/.test(text)) info.literals.add(text);
      if (/^\/api\/[\w\-./\[\]]*$/.test(text)) info.apis.add(text.replace(/\/$/, ""));
      if (/^studio\.[a-z][a-z0-9_]{2,60}$/.test(text)) info.jobs.add(text);
      for (const match of text.matchAll(/studio\.(studio_[a-z0-9_]+)/g)) info.sqlNames.add(match[1]);
      for (const match of text.matchAll(/\bstudio\.[a-z]+(?:-[a-z]+)*\.v\d+\b/g)) info.ai.add(match[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const match of file.text.matchAll(/process\.env\.([A-Z][A-Z0-9_]{1,80})\b|process\.env\[["']([A-Z][A-Z0-9_]{1,80})["']\]/g)) info.env.add(match[1] ?? match[2]);
  for (const match of file.text.matchAll(/\b(studio\.[a-z]+(?:-[a-z]+)*\.v\d+)\b/g)) info.ai.add(match[1]);
  const lines = file.text.split("\n");
  for (const [index, text] of lines.entries()) {
    if (info.open.length >= 20) break;
    const comment = text.match(/(?:\/\/|\/\*|^\s*\*|--)\s*(.*\b(?:TODO|FIXME|HACK|XXX)\b.*|.*\bnot (?:yet )?(?:implemented|done|supported)\b.*|.*\b(?:temporarily )?disabled\b.*)$/i);
    if (comment) info.open.push({ line: index + 1, text: compact(comment[1], 170) });
  }
  return info;
}

function parseSql(file: SourceFile, out: Map<string, SqlDefinition>) {
  const lines = file.text.split("\n");
  for (const [index, text] of lines.entries()) {
    const match = text.match(/^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(TABLE|FUNCTION)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:studio\.)?"?([a-z][a-z0-9_]{2,80})"?/i);
    if (match && /^studio_/.test(match[2])) out.set(match[2], { name: match[2], kind: match[1].toLowerCase() as "table" | "function", path: file.path, blob: file.blob, line: index + 1 });
  }
}

export function buildCodeMap(sources: SourceFile[], options: { workflows?: string[] } = {}): CodeMap {
  const files = new Map<string, FileInfo>();
  const sql = new Map<string, SqlDefinition>();
  const present = new Set(sources.map(file => file.path));
  for (const file of [...sources].sort((a, b) => a.path < b.path ? -1 : 1)) {
    if (file.path.endsWith(".sql")) parseSql(file, sql);
    else files.set(file.path, parseTs(file));
  }
  const resolve = (from: string, spec: string) => resolveImport(from, spec, path => present.has(path) && files.has(path));
  const routes: Array<{ path: string; route: string; kind: "page" | "api"; dir: string }> = [];
  for (const path of files.keys()) {
    const next = nextRoute(path);
    if (next) routes.push({ path, ...next, dir: dirname(path) });
  }
  const owned = new Map<string, string[]>();
  for (const route of routes) owned.set(featureKey(route.kind, route.route), []);
  const keyOf = new Map(routes.map(r => [r.path, featureKey(r.kind, r.route)]));
  const dirOwner = new Map<string, string>();
  for (const route of routes) {
    const key = keyOf.get(route.path)!;
    if (!dirOwner.has(route.dir) || route.kind === "page") dirOwner.set(route.dir, key);
  }
  for (const path of files.keys()) {
    let dir = dirname(path);
    while (true) {
      const key = dirOwner.get(dir);
      if (key) { owned.get(key)!.push(path); break; }
      if (!dir) break;
      dir = dirname(dir);
    }
  }
  // Job kinds map to the files that handle them on the Mac or worker.
  const handlerFiles = new Map<string, string[]>();
  for (const info of files.values()) {
    if (!/^(?:lib\/studio\/(?:worker|companion)\/|scripts\/studio-companion\.ts$)/.test(info.path) || /\.test\./.test(info.path)) continue;
    for (const job of info.jobs) handlerFiles.set(job, [...(handlerFiles.get(job) ?? []), info.path]);
  }
  const apiRoutes = routes.filter(route => route.kind === "api");
  const apiMatchers = apiRoutes.map(route => ({ route: route.route, key: featureKey("api", route.route),
    pattern: new RegExp(`^${route.route.split("/").map(part => /^\[.*\]$/.test(part) ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/")}$`) }));
  const workflows = new Set(options.workflows ?? []);
  const features = new Map<string, MapFeature>();
  const fileFeatures = new Map<string, string[]>();
  let functionCount = 0;
  for (const route of routes) {
    const key = keyOf.get(route.path)!;
    if (features.has(key)) continue;
    const own = (owned.get(key) ?? []).filter(path => !/\.test\.tsx?$/.test(path));
    const closure = new Map<string, number>(own.map(path => [path, 0]));
    const queue = [...own];
    while (queue.length) {
      const path = queue.shift()!;
      const depth = closure.get(path)!;
      if (depth >= 3 || closure.size >= 60) continue;
      for (const { spec } of files.get(path)!.imports) {
        const target = resolve(path, spec);
        if (!target || closure.has(target) || /\.test\./.test(target) || /^components\/ui\//.test(target) || closure.size >= 60) continue;
        closure.set(target, depth + 1);
        queue.push(target);
      }
    }
    const infos = [...closure.keys()].map(path => files.get(path)!);
    const env = new Set<string>(), jobs = new Set<string>(), apis = new Set<string>(), ai = new Set<string>(), tables = new Set<string>(), sqlFunctions = new Set<string>();
    const anchors = new Map<string, { path: string; blob: string; from?: number; to?: number }>(infos.map(info =>
      [info.path, { path: info.path, blob: info.blob, from: 1, to: info.lineCount }]));
    const actions = new Set<string>(), handlers = new Set<string>();
    const settings = new Set<string>();
    const operations: NonNullable<CodeFeature["operations"]> = [];
    const open: CodeFeature["open"] = [];
    for (const info of infos) {
      for (const value of info.settings) settings.add(value);
      if (own.includes(info.path)) for (const [name, line] of info.operations) {
        if (operations.length >= 16) break;
        operations.push({ name, path: info.path, blob: info.blob, from: line, to: line });
      }
      for (const value of info.env) env.add(value);
      for (const value of info.jobs) jobs.add(value);
      for (const value of info.apis) apis.add(value);
      for (const value of info.ai) ai.add(value);
      for (const name of new Set([...info.calls, ...info.sqlNames])) {
        const def = sql.get(name);
        if (!def) { if (info.calls.has(name)) sqlFunctions.add(name); continue; }
        (def.kind === "table" ? tables : sqlFunctions).add(name);
        anchors.set(def.path, { path: def.path, blob: def.blob, from: def.line, to: def.line });
      }
      if (info.useServer) for (const item of info.exports) if (item.kind === "action") actions.add(`${info.path}#${item.name}`);
      if (own.includes(info.path)) for (const item of info.open) if (open.length < 12) open.push({ path: info.path, line: item.line, text: redactConversation(item.text).text.slice(0, 170) });
    }
    for (const job of jobs) for (const path of (handlerFiles.get(job) ?? []).slice(0, 2)) {
      const info = files.get(path)!;
      handlers.add(`${job} -> ${path}`);
      anchors.set(path, { path, blob: info.blob, from: 1, to: info.lineCount });
    }
    const apiTargets = new Set<string>();
    for (const api of apis) for (const matcher of apiMatchers) if (matcher.pattern.test(api.split("?")[0])) apiTargets.add(matcher.route);
    for (const name of workflows) if (infos.some(info => info.literals.has(name))) ai.add(name);
    // Functions: this feature's own exports first, then the named imports it takes from library modules.
    const functions: CodeFeature["functions"] = [];
    const seen = new Set<string>();
    const add = (info: FileInfo, item: Export) => {
      const id = `${info.path}#${item.name}`;
      if (seen.has(id) || functions.length >= 48) return;
      seen.add(id);
      functions.push({ name: item.name, params: item.params, ...(item.returns ? { returns: item.returns } : {}), path: info.path, blob: info.blob, from: item.from, to: item.to, kind: item.kind });
      anchors.set(info.path, { path: info.path, blob: info.blob, from: 1, to: info.lineCount });
    };
    for (const info of infos.filter(info => own.includes(info.path))) for (const item of info.exports.slice(0, 16)) add(info, item);
    for (const info of infos.filter(info => own.includes(info.path))) for (const { spec, names } of info.imports) {
      const target = resolve(info.path, spec);
      if (!target || own.includes(target)) continue;
      for (const item of files.get(target)!.exports) if (names.includes(item.name)) add(files.get(target)!, item);
    }
    functionCount += functions.length;
    const anchorList = [...anchors.values()].sort((a, b) => a.path < b.path ? -1 : 1).slice(0, 80);
    const title = route.route === "/" ? "Home" : route.route;
    const featureBase = {
      key, kind: route.kind, route: route.route, title, fingerprint: sha256(JSON.stringify(anchorList.map(a => [a.path, a.blob]))),
      files: anchorList, functions, settings: [...settings].sort().slice(0, 20), operations, actions: [...actions].sort().slice(0, 24), apis: [...apiTargets].sort().slice(0, 24),
      tables: [...tables].sort().slice(0, 30), sqlFunctions: [...sqlFunctions].sort().slice(0, 30), jobs: [...jobs].sort().slice(0, 16),
      handlers: [...handlers].sort().slice(0, 16), ai: [...ai].sort().slice(0, 16), env: [...env].sort().slice(0, 30), open,
    };
    const feature: MapFeature = { ...featureBase, area: codeFeatureArea(featureBase) };
    features.set(key, feature);
    for (const anchor of anchorList) fileFeatures.set(anchor.path, [...(fileFeatures.get(anchor.path) ?? []), key]);
  }
  return { features, files, sql, fileFeatures, stats: { pages: routes.filter(r => r.kind === "page").length, apiRoutes: apiRoutes.length, functions: functionCount, files: files.size } };
}

/** Plain-text evidence for one feature. Anchor tags are what the extraction quotes and what freshness checks later. */
export function renderDigest(feature: MapFeature, history: CodeFeature["history"], commit: { sha: string; date: string }): { text: string; redactions: number } {
  const list = (title: string, items: string[]) => items.length ? [`${title}: ${items.join(", ")}`] : [];
  const lines = [
    `# ${feature.kind === "api" ? "API route" : "Page"} ${feature.route} at commit ${commit.sha} (${commit.date})`,
    `Title: ${feature.title}`,
    "## Overview facts",
    `Route ${feature.route} is served by ${feature.files.filter(f => /(?:page|route)\.tsx?$/.test(f.path)).map(anchorTag).join(" ") || "this feature's files"}.`,
    `It spans ${feature.files.length} files. Server actions: ${feature.actions.length ? feature.actions.join(", ") : "none"}. API routes called: ${feature.apis.length ? feature.apis.join(", ") : "none"}.`,
    "## How it works",
    ...(feature.operations ?? []).map(call => `Call ${call.name} ${anchorTag(call)}`),
    ...list("Background jobs", feature.jobs), ...list("Companion or worker handlers", feature.handlers), ...list("AI workflows and prompts", feature.ai),
    "## Implementation",
    ...feature.functions.slice(0, 16).map(fn => `${fn.kind} ${fn.name}(${fn.params})${fn.returns ? `: ${fn.returns}` : ""} ${anchorTag(fn)}`),
    ...list("Tables", feature.tables), ...list("SQL functions", feature.sqlFunctions), ...list("Environment and settings keys (names only)", [...feature.env, ...(feature.settings ?? [])]),
    ...feature.files.filter(f => !feature.functions.some(fn => fn.path === f.path)).slice(0, 10).map(f => `file ${anchorTag(f)}`),
    "## History",
    ...(history.length ? history.slice(0, 5).map(c => `${c.sha.slice(0, 8)} ${c.at.slice(0, 10)} "${c.subject}" (+${c.added}/-${c.removed}) paths ${c.paths.slice(0, 4).join(", ")}${c.symbols.length ? ` symbols ${c.symbols.join(", ")}` : ""}${c.hunks ? `\n  changes: ${c.hunks}` : ""}`) : ["No commit in the processed range touched this feature."]),
    "## Open items",
    ...(feature.open.length ? feature.open.map(item => `${anchorTag({ path: item.path, blob: feature.files.find(f => f.path === item.path)?.blob ?? "0000000", from: item.line })} ${item.text}`) : ["No TODO or not-done marker found."]),
  ];
  const redacted = redactConversation(lines.join("\n"));
  return { text: redacted.text.slice(0, 9000), redactions: redacted.redactions };
}
