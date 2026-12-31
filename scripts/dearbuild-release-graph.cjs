// The serving slots have no .git directory. Export parent links and fixed area codes
// from the reviewed checkout. Never publish subjects, paths or authors.
const {execFileSync} = require("node:child_process");
const {readFileSync, writeFileSync, renameSync, existsSync, unlinkSync} = require("node:fs");
function readGit(root, ...args) {
  return execFileSync("git", ["--no-lazy-fetch", "--no-replace-objects", ...args], {
    cwd:root, encoding:"utf8", maxBuffer:4*1024*1024, timeout:10000,
    env:{PATH:process.env.PATH, GIT_CONFIG_NOSYSTEM:"1", GIT_CONFIG_GLOBAL:"/dev/null", GIT_ALLOW_PROTOCOL:""}
  });
}
function graph(root, head) {
  const git = (...args) => readGit(root,...args).trim();
  if (!/^[a-f0-9]{40}$/.test(head) || git("rev-parse","HEAD")!==head ||
      git("rev-parse","--is-shallow-repository")!=="false" ||
      existsSync(git("rev-parse","--path-format=absolute","--git-path","info/grafts")))
    throw Error("Incomplete Git history");
  return git("rev-list","--parents","--topo-order",head);
}
// Export only fixed codes. The first-parent diff includes the net edits of a
// merge, including its conflict resolutions, without counting side commits twice.
function area(path) {
  if (!/\.(?:[cm]?[jt]sx?|swift|sql|prisma|py|sh)$/.test(path) ||
      /(?:^|\/)(?:__tests__|fixtures?|tests?)\/|\.(?:spec|test|fixture)\./.test(path)) return;
  if (/^(?:app\/\(main\)\/dearbuild\/|app\/api\/build\/|lib\/build\/|scripts\/(?:build\/|dearbuild-))/.test(path)) {
    const name=path.split("/").pop();
    if (/^(?:tracked-|thread-(?:sync|center|knowledge|history)|work-pipeline)/.test(name)) return "threads";
    if (/^(?:project-context|context-|mac-context)/.test(name)) return "context";
    if (/^(?:owner-(?:change-history|release)|release-|dearbuild-release-)/.test(name)) return "history";
    if (/^(?:thread-recall|recall-|outcome-|architecture|source-graph)/.test(name)) return "knowledge";
    if (/^(?:chat-task|owner-chat-task|chat-settlement|task-)/.test(name)) return "tasks";
    if (/^(?:library-|review-|pin-)/.test(name)) return "feedback";
    return "dearbuild";
  }
  if (/^(?:app\/\(main\)\/(?:admin\/)?platform\/|app\/api\/admin\/platform\/|lib\/platform\/)/.test(path)) return "platform";
  if (/^(?:app\/\(main\)\/studio\/|app\/api\/studio\/|lib\/studio\/|scripts\/studio-)/.test(path))
    return /(?:^|\/)library[./-]/.test(path) ? "library" : "studio";
  if (/^(?:app\/\(main\)\/crm\/|app\/api\/crm\/|lib\/crm\/)/.test(path)) return "crm";
  if (path.startsWith("lib/auth/")) return "access";
  if (path.startsWith("lib/ai/")) return "ai";
  if (path.startsWith("prisma/")) return "database";
  if (path.startsWith("video-editor/")) return "editor";
  if (path==="deploy-local-build.sh" || path.startsWith("scripts/deploy-")) return "deployment";
}
function sourceAreas(root,head) {
  if (!/^[a-f0-9]{40}$/.test(head)) throw Error("Invalid revision");
  const raw=readGit(root,"log","--first-parent","--diff-merges=first-parent","-n","512",
    "--no-renames","--no-textconv","--no-ext-diff","--no-show-signature","--name-only","-z","--format=%x00%H",head,"--");
  const areas={};
  if (!raw.startsWith("\0"+head+"\0")) throw Error("Missing head");
  for (const record of raw.slice(1).split("\0\0")) {
    const [id,...paths]=record.split("\0");
    if (!/^[a-f0-9]{40}$/.test(id) || areas[id]) throw Error("Invalid source history");
    areas[id]=[...new Set(paths.map(p=>area(p.replace(/^\n/,""))).filter(Boolean))].sort();
  }
  return areas;
}
// Optional, isolated service tests. The release graph and signed production
// measurements are independent. Never export TAP output or environment data.
// A release can carry fixed evidence codes only. No test output or user data.
function recallCheck(root) {
  if(!existsSync(require("node:path").join(root,"lib/build/recall-release.test.ts"))) return;
  try {
    const tap=execFileSync(process.execPath,["--import","tsx","--test","--test-reporter=tap",
      "lib/build/recall-release.test.ts"],{
      cwd:root,timeout:15000,maxBuffer:65536,encoding:"utf8",stdio:["ignore","pipe","pipe"],
      env:{PATH:process.env.PATH,TSX_DISABLE_CACHE:"1",NODE_ENV:"test"}
    }).split(/\r?\n/);
    if(["ok 1 - corrected-choice-v1","# tests 1","# pass 1","# fail 0","# skipped 0","# cancelled 0","# todo 0"]
      .every(line=>tap.includes(line))) return "corrected-choice-v1";
  } catch { /* Missing evidence never invalidates the parent graph. */ }
  console.warn("Isolated recall result unavailable.");
}
function importCheck(root,identity) {
  const {join}=require("node:path");
  const output=join(root,".next","dearbuild-import-check.json");
  const tmp=output+"."+process.pid;
  try {
    if(existsSync(output)) unlinkSync(output);
    if(!existsSync(join(root,"lib/studio/library-import.test.ts"))) return;
    const report=execFileSync(process.execPath,["--import","tsx","--test","--test-reporter=tap",
      "--test-name-pattern=^repeat-video-v1 (estio|substo)$","lib/studio/library-import.test.ts"],{
      cwd:root,timeout:15000,maxBuffer:65536,encoding:"utf8",stdio:["ignore","pipe","pipe"],
      env:{PATH:process.env.PATH,TSX_DISABLE_CACHE:"1",NODE_ENV:"test"}
    });
    const lines=report.split(/\r?\n/);
    if(!["ok 1 - repeat-video-v1 estio","ok 2 - repeat-video-v1 substo","# pass 2",
      "# fail 0","# skipped 0","# cancelled 0","# todo 0"].every(line=>lines.includes(line))) throw Error();
    writeFileSync(tmp,JSON.stringify({...identity,test:"repeat-video-v1"}),{flag:"wx",mode:0o644});
    try { renameSync(tmp,output); } catch (error) { unlinkSync(tmp); throw error; }
    return true;
  } catch { console.warn("Isolated import result unavailable. Keeping the release graph."); }
}
function archive(root,state,token) {
  const {lstatSync,copyFileSync,constants} = require("node:fs");
  const {join} = require("node:path");
  const history=join(state,"history");
  const file=join(root,".next","dearbuild-parents.json");
  if (!/^deploy-[0-9]{14}-[0-9]+$/.test(token) || !lstatSync(history).isDirectory() ||
      !lstatSync(file).isFile() || lstatSync(file).size>5*1024*1024) throw Error("Invalid release graph");
  const manifest=JSON.parse(readFileSync(join(state,"current-release.json"),"utf8"));
  const value=JSON.parse(readFileSync(file,"utf8"));
  if (manifest.token!==token || manifest.revision!==value.head || manifest.buildId!==value.buildId ||
      manifest.fingerprint!==value.fingerprint) throw Error("Publication mismatch");
  copyFileSync(file,join(history,token+".parents"),constants.COPYFILE_EXCL);
}
if(require.main===module && process.argv[2]==="--archive") {
  archive(require("node:path").resolve(__dirname,".."),"/home/martin/.deploy-state",process.argv[3]);
} else if(require.main===module) {
  const head=process.argv[2], output=".next/dearbuild-parents.json";
  const buildId=readFileSync(".next/BUILD_ID","utf8").trim();
  const fingerprint=readFileSync(".next/estio-source.sha256","utf8").trim();
  const parents=graph(process.cwd(),head);
  const tmp = output + "." + process.pid;
  // An optional explanation must never displace the publication graph.
  const data={head,buildId,fingerprint,parents};
  let body=JSON.stringify(data);
  const recall=recallCheck(process.cwd());
  if(recall && Buffer.byteLength(body)<5*1024*1024-100) {
    data.recall=recall;
    body=JSON.stringify(data);
  }
  try {
    const annotated=JSON.stringify({...data,areas:sourceAreas(process.cwd(),head)});
    if (Buffer.byteLength(annotated)<=5*1024*1024) body=annotated;
  } catch { console.warn("Work area descriptions unavailable. Keeping the parent graph."); }
  writeFileSync(tmp,body,{flag:"wx",mode:0o644});
  try { renameSync(tmp,output); } catch (error) { unlinkSync(tmp); throw error; }
  importCheck(process.cwd(),{head,buildId,fingerprint});
}
module.exports={graph,archive,sourceAreas,importCheck,recallCheck};
