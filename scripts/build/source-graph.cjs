// Static evidence only. The build and the local agent command use the same scanner.
// Never import application code, copy snippets or serialize URL/query values.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// A new T3 worktree can be clean and have no installed packages. Use only
// the registered release checkout of this repository, and only for the CLI.
function compiler(root) {
  let local;
  try { local = require.resolve("typescript"); }
  catch (error) {
    if (error.code !== "MODULE_NOT_FOUND" || require.main !== module) throw error;
    const unavailable = () => { throw Error("Source map needs the locked TypeScript dependency. Check the release checkout or install project dependencies."); };
    const git = require("node:child_process").execFileSync;
    const lock = dir => JSON.parse(fs.readFileSync(path.join(dir,"package-lock.json"),"utf8")).packages["node_modules/typescript"];
    try {
      const listing = git("git",["--no-optional-locks","worktree","list","--porcelain","-z"],{
        cwd:root,encoding:"utf8",timeout:5000,stdio:["ignore","pipe","ignore"],
        env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_NO_LAZY_FETCH:"1"},
      });
      const matches = listing.split("\0\0").map(row=>row.split("\0")).filter(row=>
        row.includes("branch refs/heads/release/studio-go-live") && row[0].startsWith("worktree ") &&
        !row.some(line=>line.startsWith("prunable")));
      if (matches.length!==1) unavailable();
      const release = fs.realpathSync(matches[0][0].slice(9));
      const expected = lock(root), actual = lock(release);
      if (release === root || !expected?.integrity || expected.integrity!==actual?.integrity ||
          expected.version!==actual.version) unavailable();
      const pkg = path.join(release,"node_modules/typescript");
      if (JSON.parse(fs.readFileSync(path.join(pkg,"package.json"),"utf8")).version!==expected.version) unavailable();
      local = path.join(pkg,"lib/typescript.js");
    } catch { unavailable(); }
  }
  return require(local);
}

const starts = {
  "crm-pipeline": "app/(main)/admin/contacts/_components/pipeline-board.tsx",
  "crm-deals": "app/(main)/admin/deals/actions.ts",
  "crm-tasks": "app/(main)/admin/tasks/actions.ts",
  "crm-translation": "app/(main)/admin/conversations/_components/use-chat-window-thread-translation.ts",
  "website-publication": "app/(main)/settings/website/page.tsx",
  "website-editor": "app/(main)/admin/content/pages/page.tsx",
  "website-presentation": "app/(main)/admin/content/website/appearance/page.tsx",
  "substo-public-address": "app/(main)/settings/website/domains/page.tsx",
  "studio-source-import": "app/(main)/studio/_components/library-import-form.tsx",
  "studio-source-search": "lib/studio/library-search.ts",
  "studio-watch-channel": "app/(main)/studio/_components/trends-monitor.tsx",
  "studio-source-summary": "lib/studio/library-summary.ts",
};

// Read just the pathname. An encoded substitution can stand for one complete
// segment. Never evaluate an expression or retain IDs and query values.
function requestPath(ts, arg) {
  if (!arg) return;
  if (ts.isParenthesizedExpression(arg)) return requestPath(ts,arg.expression);
  if (ts.isConditionalExpression(arg)) {
    const yes=requestPath(ts,arg.whenTrue);
    if (yes && yes===requestPath(ts,arg.whenFalse)) return yes;
    return;
  }
  if (ts.isBinaryExpression(arg) && arg.operatorToken.kind===ts.SyntaxKind.PlusToken &&
      ts.isStringLiteralLike(arg.left) && /[?#]/.test(arg.left.text))
    return requestPath(ts,arg.left);
  if (ts.isStringLiteralLike(arg)) {
    const literal=arg.text.split(/[?#]/,1)[0];
    return literal.includes("[]") ? undefined : literal;
  }
  if (!ts.isTemplateExpression(arg)) return;
  let value=arg.head.text;
  if (value.includes("[]")) return;
  for (const {expression,literal} of arg.templateSpans) {
    if (/[?#]/.test(value)) break;
    if (!value.endsWith("/") || !/^(?:[/?#]|$)/.test(literal.text) ||
        !ts.isCallExpression(expression) || !ts.isIdentifier(expression.expression) ||
        expression.expression.text!=="encodeURIComponent" || expression.arguments.length!==1) return;
    if (literal.text.includes("[]")) return;
    value+="[]"+literal.text;
  }
  return value.split(/[?#]/,1)[0];
}

function requestTarget(paths) {
  const routes=[];
  for (const file of paths) {
    if (!file.startsWith("app/") || !file.endsWith("/route.ts")) continue;
    const url=file.slice(3,-9).replace(/\/\([^/]+\)/g,"");
    const parts=url.split("/").map(part=>/^\[[\w-]+\]$/.test(part) ? null : part);
    routes.push({file,parts,priority:parts.map(p=>p===null ? "0" : "1").join("")});
  }
  return value=>{
    if (!value) return;
    const url=value.replace(/^https:\/\/(?:estio\.co|substo\.com)(?=\/)/,"").replace(/\/$/,"");
    if (!url.startsWith("/") || url.startsWith("//")) return;
    const parts=url.split("/");
    if (parts.slice(1).some(part=>!part || part==="." || part===".." ||
        (part!=="[]" && !/^[\w.+~-]+$/.test(part)))) return;
    // At the first differing segment, a literal takes priority over a parameter.
    // If that literal depends on an unknown value, the winner is uncertain.
    const matches=routes.filter(route=>route.parts.length===parts.length &&
      route.parts.every((part,i)=>part===null || parts[i]==="[]" || parts[i]===part));
    const [best,other]=matches.sort((a,b)=>a.priority===b.priority ? 0 : a.priority>b.priority ? -1 : 1);
    if (best && best.priority!==other?.priority && best.parts.every((part,i)=>parts[i]!=="[]" || part===null))
      return best.file;
  };
}

// A direct exported helper can forward one parameter after a fixed prefix.
// Only accept a single use of that parameter, with no reassignment or alias.
function forwardedRequest(ts,fn) {
  if (!fn.body || !fn.name || !fn.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword) ||
      fn.modifiers.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword)) return;
  const refs=new Map();
  let template;
  function inspect(node) {
    if (ts.isFunctionLike(node)) return;
    if (ts.isIdentifier(node)) refs.set(node.text,(refs.get(node.text)??0)+1);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text==="fetch")
      template=node.arguments[0];
    ts.forEachChild(node,inspect);
  }
  inspect(fn.body);
  if (refs.get("fetch")!==1 || !template || !ts.isTemplateExpression(template) ||
      !/^\/api\/(?:[\w-]+\/)*$/.test(template.head.text) || template.templateSpans.length!==1) return;
  const {expression,literal}=template.templateSpans[0];
  if (!ts.isIdentifier(expression) || literal.text || refs.get(expression.text)!==1) return;
  const index=fn.parameters.findIndex(p=>ts.isIdentifier(p.name) && p.name.text===expression.text && !p.dotDotDotToken);
  if (index!==-1) return {index,prefix:template.head.text};
}

// These standalone owner rehearsals run under node:test despite their app filenames.
// Keep similarly named production modules and the actual project console in the graph.
const offlineTrials = new Set([
  "app/(main)/dearbuild/local-owner-trial.ts",
  "app/(main)/dearbuild/local-decision-trial.ts",
]);

function graph(root, watch) {
  const ts = compiler(root);
  const paths = [];
  function walk(dir) {
    const absolute = path.join(root,dir);
    if (!fs.existsSync(absolute) || !fs.lstatSync(absolute).isDirectory()) return;
    watch?.addContextDependency(absolute);
    for (const entry of fs.readdirSync(absolute, { withFileTypes:true })) {
      if (/^(?:__tests__|fixtures|node_modules|\.)/.test(entry.name)) continue;
      const file = dir + "/" + entry.name;
      if (entry.isDirectory()) walk(file);
      if (entry.isFile() && /\.tsx?$/.test(file) && !offlineTrials.has(file) &&
          !/\.(test|spec|fixture|d)\./.test(file) && !/\.acceptance\.tsx?$/.test(entry.name) &&
          !/^(?:test-|offline-browser\.)/.test(entry.name)) paths.push(file);
    }
  }
  for (const dir of ["app","components","lib","scripts/build","utils"]) walk(dir);
  if (fs.existsSync(path.join(root,"middleware.ts"))) paths.push("middleware.ts");
  paths.sort();
  const hash = crypto.createHash("sha256");
  function read(file) {
    const full = path.join(root,file);
    if (!fs.lstatSync(full).isFile()) throw Error("Invalid graph input");
    watch?.addDependency(full);
    const source = fs.readFileSync(full, "utf8");
    hash.update(file).update("\0").update(source).update("\0");
    return source;
  }
  const models = new Map(Array.from(read("prisma/schema.prisma").matchAll(/^model\s+(\w+)\s*\{/gm),
    ([,model])=>[model[0].toLowerCase()+model.slice(1),model]));
  // Some tables are owned directly by SQL migrations. Only recognize literal
  // unquoted names with a public CREATE TABLE declaration, never arbitrary aliases.
  const tables = new Set();
  const migrations = path.join(root,"prisma/migrations");
  if (fs.existsSync(migrations) && fs.lstatSync(migrations).isDirectory()) {
    watch?.addContextDependency(migrations);
    for (const dir of fs.readdirSync(migrations).sort()) {
      if (!/^\d+_[\w-]+$/.test(dir) || !fs.lstatSync(path.join(migrations,dir)).isDirectory()) continue;
      const script = "prisma/migrations/"+dir+"/migration.sql";
      if (!fs.existsSync(path.join(root,script))) continue;
      const sql = read(script).replace(/\/\*[\s\S]*?\*\//g," ");
      for (const [,action,table] of sql.matchAll(/^\s*(create|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?([a-z_]\w*)\s*(?=[(;])/gim)) {
        const name = table.toLowerCase();
        if (action.toLowerCase()==="create") tables.add(name);
        else tables.delete(name);
      }
    }
  }
  const features = JSON.parse(read("lib/build/pilot/features.json"));
  const files = new Set(paths);
  const target = requestTarget(paths);
  const database = new Set();
  const helpers = new Map();
  const calls = [];
  const nodes = paths.map(file=>{
    const source = ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,false);
    const imports = new Map(), shadowed = new Set();
    const edges = new Map();
    let partial = !!source.parseDiagnostics.length;
    const link = (to,kind,node)=>{
      if (!to) { partial=true; return; }
      if (!files.has(to)) database.add(to);
      const key = to+"|"+kind;
      if (!edges.has(key)) edges.set(key,[to,kind,source.getLineAndCharacterOfPosition(node.getStart(source)).line+1]);
    };
    function resolve(ref,kind,node) {
      if (!ref.startsWith(".") && !ref.startsWith("@/")) return;
      const base = ref.startsWith("@/") ? ref.slice(2) : path.posix.join(path.posix.dirname(file),ref);
      if (/\.(css|svg|json|png)$/.test(base)) return;
      const resolved=["",".ts",".tsx","/index.ts","/index.tsx"].map(ext=>base+ext).find(p=>files.has(p));
      link(resolved,kind,node);
      return resolved;
    }
    const headings=new Set();
    function visit(node) {
      // Only literal screen headings qualify. Avoid dynamic content, nested
      // elements, arbitrary title attributes and component implementation text.
      if (file.endsWith("/page.tsx")) {
        let title;
        if(ts.isJsxElement(node) && node.openingElement.tagName.getText(source)==="h1" &&
          node.children.length===1 && ts.isJsxText(node.children[0])) title=node.children[0].text;
        if((ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)) &&
          /^(SettingsPage|FormPage|PageHeader)$/.test(node.tagName.getText(source))) {
          const attr=node.attributes.properties.find(p=>ts.isJsxAttribute(p) && p.name.getText(source)==="title");
          if(attr?.initializer && ts.isStringLiteral(attr.initializer)) title=attr.initializer.text;
        }
        const label=title?.trim().replace(/\s+/g," ").replace(/&amp;/g,"&");
        if(label && label.length<=100 && !/[<>]/.test(label)) headings.add(label);
      }
      if (node.name && ts.isIdentifier(node.name) && !ts.isImportSpecifier(node)) shadowed.add(node.name.text);
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        const clause = node.importClause;
        const names = clause?.namedBindings ?? node.exportClause;
        const types = clause?.isTypeOnly || node.isTypeOnly ||
          (!clause?.name && names?.elements?.length && names.elements.every(e=>e.isTypeOnly));
        const from=resolve(node.moduleSpecifier.text,types ? "type" : "import",node);
        if (from && !types && clause && names && ts.isNamedImports(names)) {
          for (const spec of names.elements) if (!spec.isTypeOnly)
            imports.set(spec.name.text,from+"#"+(spec.propertyName ?? spec.name).text);
        }
      }
      if (ts.isCallExpression(node)) {
        const arg = node.arguments[0];
        const call = node.expression;
        if (call.kind===ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(call) && call.text==="require")) {
          if (arg && ts.isStringLiteralLike(arg)) resolve(arg.text,"lazy",node);
          else partial = true;
        }
        if (ts.isIdentifier(call) && call.text==="fetch") {
          const value = requestPath(ts,arg);
          if (!value || value.startsWith("/") || /^https:\/\/(?:estio\.co|substo\.com)\//.test(value))
            link(target(value),"fetch",node);
        } else if (ts.isIdentifier(call) && imports.has(call.text)) {
          calls.push({file,shadowed,name:call.text,helper:imports.get(call.text),
            line:source.getLineAndCharacterOfPosition(node.getStart(source)).line+1,
            args:node.arguments.some(ts.isSpreadElement) ? [] : node.arguments.map(a=>requestPath(ts,a))});
        }
      }
      if (ts.isPropertyAccessExpression(node) && models.has(node.name.text)) {
        // Type assertions and parentheses do not change the receiver.
        let receiver = node.expression;
        while (ts.isParenthesizedExpression(receiver) || ts.isAsExpression(receiver) ||
               ts.isTypeAssertionExpression(receiver) || ts.isNonNullExpression(receiver) ||
               ts.isSatisfiesExpression(receiver)) receiver = receiver.expression;
        if (ts.isIdentifier(receiver) && ["prisma","db","tx"].includes(receiver.text))
          link("Prisma/"+models.get(node.name.text),"model",node);
      }
      if (ts.isTaggedTemplateExpression(node) && /^(?:Prisma\.sql|[\w.]+\.\$(?:query|execute)Raw)$/.test(node.tag.getText(source))) {
        const parts = ts.isTemplateExpression(node.template)
          ? [node.template.head,...node.template.templateSpans.map(span=>span.literal)] : [node.template];
        for (const part of parts) {
          const literal = (part.text + (part===parts.at(-1) ? "" : ".")).replace(/'[^']*'|--[^\n]*|\/\*[\s\S]*?\*\//g," ");
          for (const [,name] of literal.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+(?:public\.)?([a-z_]\w*)\b(?!\.)/ig)) {
            const table = name.toLowerCase();
            if (tables.has(table)) link("public/"+table,"sql",part);
          }
          for (const [,table] of part.text.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+studio\.([a-z_]\w*)\b/ig))
            link("studio/"+table,"sql",part);
          for (const [,table] of part.text.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+(?:public\.)?"(\w+)"/ig)) {
            if (models.get(table[0].toLowerCase()+table.slice(1))===table) link("Prisma/"+table,"sql",part);
          }
        }
      }
      ts.forEachChild(node,visit);
    }
    visit(source);
    if (source.text.includes("fetch") && !source.parseDiagnostics.length && !shadowed.has("fetch") && !imports.has("fetch")) {
      for (const fn of source.statements) if (ts.isFunctionDeclaration(fn)) {
        const helper=forwardedRequest(ts,fn);
        if (helper) helpers.set(file+"#"+fn.name.text,helper);
      }
    }
    const directive = source.statements[0]?.expression?.text;
    const layer = file.endsWith("/page.tsx") ? "Screen" : file.endsWith("/route.ts") ? "API" :
      file.startsWith("scripts/") ? "Worker" : directive==="use server" ? "Server" :
      file.endsWith(".tsx") || directive==="use client" ? "UI" :
      source.statements.some(s=>s.moduleSpecifier?.text==="server-only") ? "Server" : "Module";
    return {file,layer,partial,edges:[...edges.values()],...(headings.size===1?{heading:[...headings][0]}:{})};
  });
  // Keep the edge at the caller. Adding all destinations to the shared client
  // would incorrectly connect unrelated features that use the same helper.
  const callers=new Map(nodes.map(node=>[node.file,node]));
  for (const call of calls) {
    const helper=helpers.get(call.helper);
    if (!helper) continue;
    const node=callers.get(call.file);
    const path=call.args[helper.index];
    const route=path && !call.shadowed.has(call.name) && target(helper.prefix+path);
    if (!route) { node.partial=true; continue; }
    if (!node.edges.some(([to,kind])=>to===route && kind==="fetch")) node.edges.push([route,"fetch",call.line]);
  }
  // Schema declarations are searchable across the project. Without a real
  // edge they cannot supply a path, enter a feature plan or imply edition use.
  const data = new Set(database);
  for (const model of models.values()) data.add("Prisma/"+model);
  for (const file of [...data].sort()) nodes.push({file,layer:"Data",partial:!database.has(file),edges:[]});
  const entries = features.map(({id,name,app,area,source})=>({
    id:"pilot-20261220-"+id, name, app, area,
    files:[...new Set([starts[id],source].filter(p=>files.has(p)))],
  }));
  hash.update(JSON.stringify(entries)).update(JSON.stringify(nodes));
  return {version:1,digest:hash.digest("hex"),entries,nodes};
}

// This loader runs only in the Node server build. The placeholder stays empty
// in environments without this compiler and cannot masquerade as a valid scan.
module.exports = function() {
  return JSON.stringify(graph(this.rootContext,this));
};
module.exports.graph = graph;

if (require.main===module) {
  const query = process.argv[2];
  const destination = process.argv[4];
  if (process.argv.length > 3 && (process.argv.length !== 5 || process.argv[3] !== "--to" || !destination || query.startsWith("--"))) {
    console.error("Expected one feature or source followed by --to and an exact destination.");
    process.exitCode = 1;
  } else if (!query || query==="--help") {
    console.log("node scripts/build/source-graph.cjs --list | --json | (<feature-id> | <repo-path>) [--to <exact-file-or-data-node>]\nLine numbers are in the importing file. Static evidence only. Check dynamic and runtime links separately.");
  } else {
    const data = graph(path.resolve(__dirname,"../.."));
    const {entries,nodes,digest} = data;
    if (query==="--json") console.log(JSON.stringify(data));
    else if (query==="--list") console.log(JSON.stringify(entries,null,2));
    else {
      const feature = entries.find(e=>e.id===query || e.id==="pilot-20261220-"+query);
      const byFile = new Map(nodes.map(n=>[n.file,n]));
      const files = feature ? feature.files : byFile.has(query) ? [query] : [];
      if (!files.length) {console.error("No source entry. Try --list or an exact repository path."); process.exitCode=1;}
      else {
        const {dependencies,pathsTo} = require("../../lib/build/architecture-paths.cjs");
        const {destinations,partial} = dependencies(files,byFile);
        const reverse = new Map();
        for (const n of nodes) for (const [to,kind,line] of n.edges) {
          if (!reverse.has(to)) reverse.set(to,[]);
          reverse.get(to).push([n.file,kind,line]);
        }
        if (destination) {
          if (!byFile.has(destination)) {
            console.error("No such destination in this source scan.");
            process.exitCode = 1;
          } else {
            const steps = pathsTo([destination],reverse)(files);
            console.log(JSON.stringify({digest,starts:files,destination,steps,partial,
              scope:"One static source path. An empty path does not rule out dynamic links."},null,2));
          }
          return;
        }
        const pathFrom = pathsTo(files, reverse);
        const relatedPaths = entries.flatMap(entry => {
          const steps = pathFrom(entry.files);
          return steps.length ? [{ feature: entry.id, steps }] : [];
        });
        console.log(JSON.stringify({digest,feature,scope:"Static source links. Transitive results exclude type-only edges. Verify runtime behavior separately.",
          focus:files.map(f=>({...byFile.get(f),consumers:reverse.get(f)??[]})),
          relatedFeatures:relatedPaths.map(path=>path.feature), relatedPaths,
          reachable:destinations.map(node=>node.file),partial},null,2));
      }
    }
  }
}
