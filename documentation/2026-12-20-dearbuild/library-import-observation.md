# Phase 4.5e1 · Adding the same video twice

**Local observation on 20 December 2026.** Both editions returned the original source and retained the exact human notes. Each Location had one active source. Deployment and live behavior remain unknown.

The [test](../../lib/build/library-import-observation.test.ts) called [importStudioLibrary](../../lib/studio/library-import.ts) at `7d6896e41769142b509892a8ae8e7c559e6fdfe3`. Each explicit **Add source** used `https://youtu.be/Fixture0001`. The parser stored `https://www.youtube.com/watch?v=Fixture0001`. The test omitted `automatic` and `sourceId`.

## Observed sequence

The following sequence held independently for Estio east, Substo south and Estio west. A and B identify distinct request keys. Each row describes a separate database read after the action.

| Action | Sources | Record version | Stored keys | Human notes | Metadata stub calls | Summary stub calls |
| --- | ---: | ---: | --- | --- | --- | ---: |
| Add with A | 1 | 1 | A | Absent | One oEmbed and one page | 1 |
| Replace My notes | 1 | 2 | A | Two lines specific to this Location | None | 0 |
| Add again with B | 1 | 3 | A and B | Exact original text | One oEmbed and one page | 1 |
| Retry B | 1 | 3 | A and B | Exact original text | None | 1 |

The fresh request updated the original record. The retry returned the same ID without changing the saved payload or version. A retry still requested a summary. The stub gives no evidence about job creation, deduplication or completion.

All three Locations used the same URL, Clerk ID string and raw keys. The two Estio Locations shared an account. Substo had a separate account. Each Location received a distinct source ID. Other Locations kept their IDs, versions, URLs and payloads throughout. A deliberately inconsistent Substo session for Estio east reached the transactional membership check. It returned 403 without changing the sources or requesting a summary.

## Sample evidence for 4.5e2

The [owner trial](owner-question-first-journey.md) uses **synthetic preferences only**. Neither preference establishes a Studio requirement. The test used [the trial seed](../../lib/build/new-conversation.test.fixture.ts) and [readSubjectBriefing](../../lib/build/subject-briefing.ts). The alias **Add source** resolved to **Import video**, project `estio-pilot`, subject `synthetic-import-video`, revision 3. Estio's pending revision 5 stayed out of the result.

| Edition | Accepted sample decision | Original feedback | Comparison with the fresh request |
| --- | --- | --- | --- |
| Estio | `estio-duplicate` rev 4 · Reuse the existing source for a duplicate URL. Preserve human notes. | `estio-feedback` rev 1 | Both reuse and note retention match. |
| Substo | `substo-duplicate` rev 2 · Create a separate source for each import of a duplicate URL. | `substo-feedback` rev 1 | One source differs from the requested two. This sample gives no rule for notes. |

The test checked the exact original wording, including Estio's spaces and CRLF. The TAP diagnostics contain both citations and the measured results. Neither sample specifies retry behavior. The test compared the seeded Build records before and after the reads and imports. They stayed unchanged.

## Scope and reproduction

The [fixture](../../lib/build/library-import-observation.test.fixture.ts) used [private PostgreSQL](../../lib/build/test-postgres.ts) with a Unix socket and minimal CRM tables. It applied the [Studio schema](../../prisma/migrations/20261028100000_studio_schema/migration.sql) and [bin migration](../../prisma/migrations/20261207183742_studio_bin/migration.sql). It ran Prisma queries, membership and active-profile checks, transaction locks, [replaceSourceNotes](../../lib/studio/source-note-service.ts) and `studio.studio_save_record`. It simulated sign-in, Studio access, absent YouTube credentials, page and oEmbed responses, and summary scheduling.

This check covers sequential successful imports. It excludes browser and route behavior, real identity and database privileges, the full migration history, concurrent requests, remote failures, background enrichment and deployed artifacts.

Run the following block from the candidate root on macOS with the existing dependencies. It follows the [isolated checks](../2026-12-19-dearbuild/combined-checks.md) with a private Git index. Require strict TypeScript success and six passing tests with zero skips. The original run used Node 26.6.0, Prisma 6.19.2 and PostgreSQL 17.10.

```zsh
set -euo pipefail
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 /usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network-outbound (remote ip "*:*"))' python3 - <<'PY'
from pathlib import Path
import sys, tempfile, os, subprocess as sp, shutil, json, re
pin="7d6896e41769142b509892a8ae8e7c559e6fdfe3"
files=["lib/build/library-import-observation.test.ts", "lib/build/library-import-observation.test.fixture.ts",
       "documentation/2026-12-20-dearbuild/library-import-observation.md"]
with tempfile.TemporaryDirectory(prefix="dearbuild-suite.",dir="/tmp") as tmp:
    root=Path(tmp).resolve()
    os.environ["GIT_INDEX_FILE"]=str(root/"index")
    def git(*args):
        return sp.check_output(["git",*args])
    git("read-tree",pin)
    git("add","--",*files)
    git("diff","--cached","--check",pin)
    print(git("diff","--cached","--stat",pin).decode(),flush=True)
    tree=git("write-tree").decode().strip()
    print("tree",tree,flush=True)
    archive=git("archive",tree,"--","lib","prisma","tsconfig.json","package.json",
                "tests/dearbuild-review-runtime/offline.cjs")
    sp.run(["tar","-xf","-","-C",root],input=archive,check=True)
    mods=root/"node_modules"
    mods.mkdir()
    for src in Path("node_modules").resolve(strict=True).iterdir():
        if src.name in (".prisma",".cache"):continue
        if src.name in ("prisma","@prisma"): shutil.copytree(src,mods/src.name)
        else: (mods/src.name).symlink_to(src)
    os.chdir(root)
    (root/"home").mkdir()
    node=shutil.which("node")
    url="postgresql://127.0.0.1:1/dearbuild_fixture"
    env=dict(PATH=str(Path(node).parent)+":/usr/bin:/bin",HOME=str(root/"home"),TMPDIR=str(root),NODE_ENV="test",
        NODE_OPTIONS="--require "+str(root/"tests/dearbuild-review-runtime/offline.cjs"),DATABASE_URL=url,DIRECT_URL=url,
        DEARBUILD_TEST_PG_BIN="/opt/homebrew/opt/postgresql@17/bin",PRISMA_GENERATE_SKIP_AUTOINSTALL="1",
        CHECKPOINT_DISABLE="1",NPM_CONFIG_OFFLINE="true",NEXT_TELEMETRY_DISABLED="1")
    if root.parent!=Path("/tmp").resolve() or root!=Path.cwd() or not root.name.startswith("dearbuild-suite."):sys.exit("Unsafe directory")
    schema=root/"prisma/schema.prisma"
    cli=mods/"prisma/build/index.js"
    for path in (schema,cli,mods/"@prisma/client/generator-build/index.js",mods/"@prisma/client",mods/".prisma/client"):
        if path.resolve()!=path or path.is_symlink(): raise RuntimeError("Linked Prisma input or output")
    expected='generator client {\n  provider = "prisma-client-js"\n}'
    if schema.read_text().count("generator") != 1 or expected not in schema.read_text():
        raise RuntimeError("Unexpected generator")
    def run(*args):
        return sp.run([node,"--v8-pool-size=2",*args],env=env).returncode
    if run(cli,"generate","--schema",schema): raise RuntimeError("generation")
    Path("focused.json").write_text(json.dumps({"extends":"./tsconfig.json",
        "compilerOptions":{"strict":True,"noEmit":True,"incremental":False},"include":files[:2]}))
    rc=run("--import","tsx","--test","--test-concurrency=1","--test-reporter=tap",files[0])
    tc=run("node_modules/typescript/bin/tsc","-p","focused.json","--pretty","false")
    raise SystemExit(rc or tc)
PY
```
