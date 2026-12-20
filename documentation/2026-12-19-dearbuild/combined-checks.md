# DearBuild local integration checks

Use a clean test candidate on the Mac. Run the first block as a fresh zsh script from the checkout root. Keep both client generations inside the checked Python block. A missing shell variable or a linked client path must stop the run. The exit trap clears the temporary copy. The source copy comes from the current commit. The pre-project schema and the earlier strict node reader come from release revision `3b7c7ee7`. Both revisions must exist locally. Use the existing dependency link. Verify the PostgreSQL 17 tools and local Chrome are present. The access denial tests use the real React views with intercepted responses. The Library owner test passes captured requests through middleware and handlers with simulated Clerk and disposable PostgreSQL. No database URL, session, worker environment or API credentials are needed.

The commands generate both clients in a temporary directory. The migration rehearsal uses these prepared clients and checks empty, populated, repeated and restored fixtures. They copy Prisma packages privately and link the existing dependencies and public assets for reading. The URL on port 1 only satisfies client initialization. Database tests create their own private PostgreSQL clusters. Keep the tests offline and review any new tests before adding them to the suite.

```zsh
set -e -o pipefail
export NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture DIRECT_URL=postgresql://127.0.0.1:1/dearbuild_fixture DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin PRISMA_GENERATE_SKIP_AUTOINSTALL=1 CHECKPOINT_DISABLE=1
fixture=$(mktemp -d /tmp/dearbuild-suite.XXXXXXXX)
trap 'rm -rf "$fixture"' EXIT
git archive HEAD -- tests/dearbuild-picker lib app components prisma scripts package.json tsconfig.json documentation middleware.ts design/taste/form next.config.js tailwind.config.ts | tar -xf - -C "$fixture"
ln -s "$PWD/public" "$fixture/public"
python3 - "$fixture" <<'PY'
import os,sys,shutil,pathlib
mods=pathlib.Path("node_modules").resolve()
dest=pathlib.Path(sys.argv[1])/"node_modules"
dest.mkdir()
for src in mods.iterdir():
    if src.name in (".prisma",".cache"):continue
    if src.name in ("prisma","@prisma"):shutil.copytree(src,dest/src.name)
    else: os.symlink(src,dest/src.name)
PY
git show 3b7c7ee7fc82eb4fe9981f46b9e0e580f4e19221:prisma/schema.prisma | sed '/provider = "prisma-client-js"/a\
  output = "./legacy-client"
' > "$fixture/legacy.prisma"
git show 3b7c7ee7fc82eb4fe9981f46b9e0e580f4e19221:lib/build/contract.ts > "$fixture/lib/build/prior-reader.ts"
export SCAN_ROOT="$PWD"
cd "$fixture"
python3 - "${fixture:?Missing isolated checkout}" <<'PY'
from pathlib import Path
import subprocess,sys
root=Path(sys.argv[1]).resolve(strict=True)
if root.parent!=Path('/tmp').resolve() or not root.name.startswith("dearbuild-suite.") or root!=Path.cwd():
    sys.exit("Refusing Prisma generation outside the isolated checkout")
for schema in ("legacy.prisma","prisma/schema.prisma"):
    for file in (schema,"node_modules/prisma/build/index.js","node_modules/@prisma/client","node_modules/.prisma/client","legacy-client"):
        if (root/file).resolve()!=root/file:
            sys.exit("Refusing a linked Prisma input or output")
    subprocess.run(["node","node_modules/prisma/build/index.js","generate","--schema",schema],cwd=root,check=True)
PY
export DEARBUILD_TEST_LEGACY_CLIENT="$(pwd -P)/legacy-client"
node scripts/test-dearbuild-project-migration.cjs --prepared-clients
node -e 'if(!require("@prisma/client").Prisma.ModelName.BuildProject)process.exit(1)'
node --import tsx --test --test-concurrency=2 --test-reporter=tap lib/build/*.test.ts lib/auth/{dearbuild-product-routing,host-brand,host-routing-policy,estio-public-site-policy}.test.ts lib/website-redirects/{editor-path,policy}.test.ts lib/website/{action-authority.test.ts,knowledge-publication.test.tsx} components/app-shell/app-shell.test.ts 'app/(main)/settings/integrations/whatsapp/whatsapp-routes.contract.test.ts' 'app/(main)/dearbuild/status.test.ts' 'app/(main)/dearbuild/'*.browser.test.ts tests/dearbuild-picker/*.browser.test.ts lib/studio/library-search-policy.test.ts 'app/(main)/studio/_components/'{library-browse.test.tsx,library-auto-enrich.test.ts} | tee result.log | awk '/^not ok|^# (tests|pass|fail|skipped|duration_ms)|error: / {print substr($0,1,240)}' || { grep -A20 "^[[:space:]]*not ok" result.log | head -85;exit 1; }
grep -q '^# skipped 0$' result.log
echo '{"extends":"./tsconfig.json","include":["tests/dearbuild-picker/*.browser.test.ts","lib/auth/dearbuild-product-routing.test.ts","lib/build/t3.test.ts","app/(main)/studio/_components/library-browse.tsx","app/(main)/studio/_components/library-browse.test.tsx","app/(main)/studio/_components/library-auto-enrich.test.ts","lib/studio/library-search-policy.test.ts","lib/build/talk-destination*.ts","lib/build/talk-history.test.ts","lib/build/talk-poll-cursor.test.ts","lib/build/workspace-view.test.ts","lib/build/worker-diagnostics.test.ts","lib/build/worker-action-transport.test.ts","lib/build/worker-storage.test.ts","lib/build/thread-action.test.ts","scripts/build-worker.ts","scripts/build-inventory-evidence.ts","lib/build/product-identity*.ts","lib/build/product-memory*.ts","lib/build/library-history.test.ts","app/(main)/dearbuild/*.browser.test.ts","lib/build/product-map-identity.test.ts","lib/build/product-links*.ts","lib/build/features.test.ts","lib/build/pages.test.ts","app/(main)/dearbuild/workspace.tsx","lib/build/atlas-inventory.test.ts","lib/build/atlas-preview.test.ts","scripts/atlas-preview.ts","app/api/build/**/*.ts","app/(main)/dearbuild/design/page.tsx","scripts/build-external.ts","scripts/build-recheck.ts","scripts/build/seed-stories.ts","lib/build/access.test.ts","lib/build/external.test.ts","lib/build/story.test.ts","lib/build/*.db.test.ts"],"compilerOptions":{"incremental":false,"noEmit":true}}' > focused.json
node node_modules/typescript/bin/tsc -p focused.json
python3 -B scripts/build_worker_recovery.test.py
```

Check the exit status and the test totals. Require zero skips, including the legacy client after restore. The TypeScript command covers selected entry points and their imports. This check does not exercise a signed-in browser, a live service, production throughput or the full application build.

## Additional full-map rehearsal

For the additional check, run the following block inside the temporary source copy after both client generations and before the Node suite. The temporary file is outside the Git candidate. The fixture first checks that the original reader rejects both new identity shapes. This documents the rollout boundary. Never enable writes while that reader is in use. The fixture enumerates the Git tree and reads the clean candidate. It generates independent evidence from local Git objects and submits the scan to the actual worker POST handler in process. The test uses its own synthetic bearer and a test revision. This does not constitute release approval. The worker tests separately exercise the reviewed revision and Git blob checks. This fixture adds a synthetic administrator and membership only in the temporary cluster. It never calls the worker service. The test checks startup authorization, replay denial and the public workspace projection together.

```zsh
cat > lib/build/full-map.fixture.ts <<'TS'
import test from "node:test";
import assert from "node:assert/strict";
import {buildTestDatabase} from "./test-postgres";
import {projectForDatabaseOperator} from "./project-access";
import {scanSources,isScanSource} from "./scanner";
import {nodeSpec as priorReader} from "./prior-reader";
import {nodeSpec} from "./contract";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {authorizeWorkerStart,admitWorkerStart} from "./worker-admission";
test("reconcile full map twice and admit one synthetic start with the guard installed",async t=>{
  const feature={name:"Library",kind:"feature",naming:"owner",purpose:"Add source",app:"both",product:"studio",
    intent:"Keep notes",observed:"Fixture",journey:"Paste URL",sourceRevision:"r1",sourceRefs:[],checks:[],coverage:"confirmed",freshness:"unknown"};
  assert.ok(priorReader.safeParse(feature).success);
  const productIdentity={version:1,primaryArea:"Studio",confirmations:[{actorId:"owner",revision:2,
    at:"2026-12-19T13:00:00.000Z",aliases:[],priorKeys:[]}]};
  for(const kind of ["feature","process"]){
    const stored={...feature,kind,productIdentity};
    assert.ok(nodeSpec.safeParse(stored).success);
    assert.equal(priorReader.safeParse(stored).success,false);
  }
  const root=process.env.SCAN_ROOT!;
  const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  assert.equal(git('status','--porcelain'),'');
  const revision=git("rev-parse","HEAD");
  const paths=git("ls-tree","-rz","--name-only",revision,"--","app","components","lib").split("\0").filter(isScanSource);
  const scan=scanSources(revision,paths,file=>readFileSync(join(root,file),"utf8"));
  assert.equal(git('rev-parse','HEAD'),scan.head);assert.equal(git('status','--porcelain'),'');
  const {db,sql}=await buildTestDatabase(t,process.env.DEARBUILD_TEST_PG_BIN!);
  const {snapshot}=await import("./store");
  const {POST}=await import("../../app/api/build/worker/route");
  const evidence=execFileSync(process.execPath,["--import","tsx","scripts/build-inventory-evidence.ts",root,revision],
    {encoding:"utf8"}).trim();
  assert.ok(evidence.startsWith("dearbuild-v1:estio-pilot:estio-repository:github.com/substo/estio:"+revision+":"));
  const secret=randomBytes(32).toString("hex");
  process.env.BUILD_WORKER_HTTP_SECRET=secret;
  process.env.BUILD_WORKER_ID="mac";
  const reporting=randomBytes(32).toString("hex");
  process.env.BUILD_EXTERNAL_SECRET=reporting;
  const post=async(input:typeof scan,status=200,token=secret)=>{
    const response=await POST(new Request("https://estio.co/api/build/worker",{
      method:"POST",headers:{host:"estio.co",authorization:"Bearer "+token},
      body:JSON.stringify({action:"reconcile",scan:input}),
    }));
    assert.equal(response.status,status);
    const result=await response.json();
    if(status===200)assert.equal(result.head,revision);
    return result;
  };
  const project=projectForDatabaseOperator();
  delete process.env.BUILD_INVENTORY_EVIDENCE;
  await post(scan,409);
  assert.equal(await db.buildControl.count(),0);
  process.env.BUILD_INVENTORY_EVIDENCE=evidence;
  await post(scan,403,reporting);
  assert.equal(await db.buildControl.count(),0);
  const first=await post(scan);
  const counts=async()=>Promise.all([db.buildNode.count(),db.buildEdge.count(),db.buildControl.findFirstOrThrow(),db.buildJob.count(),db.buildTalk.count(),db.buildNode.count({where:{spec:{path:['kind'],equals:'page'}}})]);
  const before=await counts();
  assert.equal(first.changed,scan.files.length); assert.equal(before[0],scan.files.length);assert.equal(before[1],scan.files.reduce((n,f)=>n+f.imports.length,0));assert.equal(before[3]+before[4],0);
  const missing=scan.files[0].id;
  const partial={...scan,files:scan.files.slice(1).map(f=>({...f,imports:f.imports.filter(id=>id!==missing)}))};
  await post(partial,409);
  assert.deepEqual(await counts(),before);
  const second=await post(scan);
  assert.deepEqual(await counts(),before);
  assert.equal(second.changed,0);assert.equal(second.affected,0);assert.equal(second.renamed,0);
  sql("-c",`ALTER TABLE "User" ADD COLUMN "authRealm" text, ADD COLUMN "platformRole" text, ADD COLUMN "clerkId" text;
    INSERT INTO "User" VALUES ('owner','estio','PLATFORM_ADMIN','clerk');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER')`);
  const target={workerId:"mac",revision:scan.head,configDigest:"b".repeat(64)};
  const grant=await authorizeWorkerStart(db,project,{authority:"owner",internalUserId:"owner",clerkUserId:"clerk",host:"estio",impersonating:false},target,{source:"independent-operator",writersStopped:true,checkedAtMs:Date.now()-50});
  const admit=()=>admitWorkerStart(db,project,{authority:"worker",...target},grant.authorizationId);
  const receipt=await admit();await assert.rejects(admit);
  const state=await snapshot(project);
  assert.equal(state.nodes.length,before[0]);assert.equal(state.edges.length,before[1]);assert.equal(state.jobs.length,0);
  const visible=JSON.stringify(state);
  for (const key of ["workerAdmission",grant.authorizationId,receipt.receiptId]) assert.equal(visible.includes(key),false);
  console.log({revision:scan.head,nodes:before[0],edges:before[1],pages:before[5],repeatChanges:second.changed,unconfiguredRejected:true,partialRejected:true,receiptHidden:true,replayDenied:true});
});
TS
node --import tsx --test --test-reporter=tap lib/build/full-map.fixture.ts
```


## Changed TypeScript files · 20 December 2026

The single compiler run stopped before it finished. A retry with 107 library test files exhausted the Node heap. Smaller groups covered all 495 changed TypeScript files present at `5f20a6c75` relative to `3b7c7ee7`. This check excluded five deleted paths. Later changes have separate focused checks.

Use `git diff --diff-filter=ACMRT --name-only 3b7c7ee7 5f20a6c75` and retain paths ending in `.ts` or `.tsx`. Use the private current client and the isolated archive procedure above. Include the tracked `types`, `tests` and `scripts` directories. Extend the project tsconfig with strict checks, no emit and no incremental output. Include `types/**/*.d.ts` with each group. Run one compiler at a time under the Mac gate.

| Paths in Git order | Files | Checked revision |
| --- | ---: | --- |
| All remaining paths after the groups below | 221 | `61844f94` |
| Under `tests/` | 83 | `5f20a6c75` |
| Under `app/` with `.test.` in the path | 40 | `5f20a6c75` |
| Under `lib/` with `.test.` in the path and filename sorting before p | 44 | `61844f94` |
| Remaining library tests, split into 27, 27, 27 and 26 files | 107 | `5f20a6c75` |

All eight groups passed. The two revisions differ in only two TypeScript paths. The Workspace comparison journey added one browser test. The [ingress fixture](../../tests/dearbuild-ingress/runtime.test.ts) now keeps the literal type of `NODE_ENV` when compiled with Next types. The emitted fixture JavaScript stayed identical. The [45 comparison checks](../2026-12-20-dearbuild/publication-workspace-journey.md) passed again with zero skips on `5f20a6c75`.

This check covers changed files in groups. It cannot detect every interaction between separate groups. No complete application build ran.
