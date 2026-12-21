// The serving slots have no .git directory. Export only parent links from the
// reviewed canonical checkout. Never put subjects, paths or authors in the file.
const {execFileSync} = require("node:child_process");
const {readFileSync, writeFileSync, renameSync, existsSync, unlinkSync} = require("node:fs");
function graph(root, head) {
  function git(...args) {
    return execFileSync("git", ["--no-lazy-fetch", "--no-replace-objects", ...args], {
      cwd:root, encoding:"utf8", maxBuffer:4*1024*1024, timeout:10000,
      env:{PATH:process.env.PATH, GIT_CONFIG_NOSYSTEM:"1", GIT_CONFIG_GLOBAL:"/dev/null", GIT_ALLOW_PROTOCOL:""}
    }).trim();
  }
  if (!/^[a-f0-9]{40}$/.test(head) || git("rev-parse","HEAD")!==head ||
      git("rev-parse","--is-shallow-repository")!=="false" ||
      existsSync(git("rev-parse","--path-format=absolute","--git-path","info/grafts")))
    throw Error("Incomplete Git history");
  return git("rev-list","--parents","--topo-order",head);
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
  writeFileSync(tmp,JSON.stringify({head,buildId,fingerprint,parents}),{flag:"wx",mode:0o644});
  try { renameSync(tmp,output); } catch (error) { unlinkSync(tmp); throw error; }
}
module.exports={graph,archive};
