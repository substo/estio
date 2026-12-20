"""Run via scripts/local-heavy-work.py from the task checkout. Use only staged or committed sources."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

suite = "tests/dearbuild-review-runtime"
node = shutil.which("node")
deps = (Path.home() / "Projects/Estio-release/node_modules").resolve(strict=True)
caddy = os.environ.get("CADDY_BIN", "")
listener = sys.argv[1:] == ["--listener-only"]
browser = sys.argv[1:] == ["--browser"]
regressions = sys.argv[1:] == ["--regressions"]
guidance = sys.argv[1:] == ["--guidance"]
lookup = sys.argv[1:] == ["--lookup"]
journey = sys.argv[1:] == ["--lookup-journey"]
combined = sys.argv[1:] == ["--all"]
if sys.argv[1:] and not (listener or browser or regressions or guidance or lookup or journey or combined):
    sys.exit("Use --listener-only, --browser, --regressions, --guidance, --lookup, --lookup-journey, --all, or no arguments")
if not node or (not listener and not regressions and not journey and not (Path(caddy).is_absolute() and os.access(caddy, os.X_OK))):
    sys.exit("Supply Node and an absolute verified CADDY_BIN. Use --listener-only for the direct Next probe.")

with tempfile.TemporaryDirectory(prefix="dearbuild-suite.", dir="/tmp") as directory:
    root = Path(directory).resolve(strict=True)
    tree = subprocess.check_output(["git", "write-tree"], text=True).strip()
    print("Source tree", tree, flush=True)
    archive = subprocess.check_output(["git", "archive", tree, "--", suite, "tests/dearbuild-association/clerk.fixture.ts",
                                       "lib", "prisma", "middleware.ts", "app", "components", "tailwind.config.ts",
                                       "tests/dearbuild-ingress/delivery", "tests/dearbuild-picker/review-page-bundle.ts",
                                       "tsconfig.json", "package.json", "Caddyfile", "scripts/deploy-server-guard.py"])
    subprocess.run(["tar", "-xf", "-", "-C", root], input=archive, check=True)
    os.chdir(root)
    mods = root / "node_modules"
    mods.mkdir()
    for src in deps.iterdir():
        if src.name in (".prisma", ".cache"):
            continue
        if src.name in ("prisma", "@prisma"):
            shutil.copytree(src, mods / src.name)
        else:
            (mods / src.name).symlink_to(src)
    (root / "home").mkdir()
    url = "postgresql://127.0.0.1:1/dearbuild_fixture"
    env = dict(PATH=str(Path(node).parent) + ":/usr/bin:/bin", HOME=str(root / "home"), TMPDIR=str(root),
               NODE_ENV="test", REVIEW_TREE=tree, NODE_OPTIONS="--require " + str(root / suite / "offline.cjs"),
               DATABASE_URL=url, DIRECT_URL=url, DEARBUILD_TEST_PG_BIN="/opt/homebrew/opt/postgresql@17/bin",
               PRISMA_GENERATE_SKIP_AUTOINSTALL="1", CHECKPOINT_DISABLE="1", NPM_CONFIG_OFFLINE="true",
               NEXT_TELEMETRY_DISABLED="1", CADDY_BIN=caddy, REVIEW_TRANSPORT="listener" if listener else "caddy")

    def run(*args):
        subprocess.run([node, "--v8-pool-size=2", *args], env=env, check=True)

    schema = root / "prisma/schema.prisma"
    cli = mods / "prisma/build/index.js"
    for command in ("validate", "generate"):
        if root.parent != Path("/tmp").resolve() or root != Path.cwd() or not root.name.startswith("dearbuild-suite."):
            sys.exit("Unsafe directory")
        for path in (schema, cli, mods / "@prisma/client/generator-build/index.js", mods / "@prisma/client", mods / ".prisma/client"):
            if path.resolve() != path or path.is_symlink():
                sys.exit("Linked Prisma input or output")
        if re.findall(r'\bgenerator\s+\w+\s*\{[^}]*\}', schema.read_text()) != [
                'generator client {\n  provider = "prisma-client-js"\n}'] or len(re.findall(r"\bgenerator\b", schema.read_text())) != 1:
            sys.exit("Require the sole default client generator")
        run(str(cli), command, "--schema", str(schema))

    if journey:
        ui = "app/(main)/dearbuild/"
        browsers = ("owner-lookup", "owner-lookup-journey", "guidance-owner-journey", "library-owner",
                    "compare-owner-journey", "filing-owner-journey", "filed-comments-owner-journey")
        checks = ["lib/build/owner-lookup.db.test.ts", *(ui + name + ".browser.test.ts" for name in browsers)]
        Path("focused.json").write_text(json.dumps({
            "extends": "./tsconfig.json", "include": [*checks, ui + "workspace.tsx"],
            "compilerOptions": {"strict": True, "incremental": False, "noEmit": True},
        }))
        run("node_modules/typescript/bin/tsc", "-p", "focused.json", "--pretty", "false")
        run("--import", "tsx", "--test", "--test-concurrency=1", "--test-reporter=tap", *checks)
        sys.exit(0)

    Path("focused.json").write_text('''{"extends":"./tsconfig.json","compilerOptions":{"strict":true,
      "incremental":false,"noEmit":true},"include":["tests/dearbuild-review-runtime/*.ts",
      "lib/build/serving-review-evidence.db.test.ts","lib/build/review-publication-admission.db.test.ts",
      "middleware.ts","app/api/build/review/route.ts","app/api/build/product-memory/route.ts",
      "tests/dearbuild-ingress/delivery/reserved*.fixture.ts*","lib/ops/process-diagnostics.ts"]}''')
    run("node_modules/typescript/bin/tsc", "-p", "focused.json", "--pretty", "false")
    def check(entry):
        run("--import", "tsx", "--test", "--test-reporter=tap", suite + entry)

    if lookup or combined:
        check("/lookup.test.ts")
    if guidance or combined:
        check("/guidance.test.ts")
    if not (regressions or browser or guidance or lookup):
        check("/runtime.test.ts")
    if browser or combined:
        # A fresh process, build, database and browser profile for each slot.
        for slot in ("3001", "3002"):
            env["REVIEW_BROWSER_SLOT"] = slot
            check("/browser.test.ts")
        del env["REVIEW_BROWSER_SLOT"]
    if regressions or combined:
        tests = ["serving-review-evidence.db", "review-publication-admission.db", "review-reserved-note.db",
                 "review-launch.db", "review-launch-http.db", "review-document-binding.db", "review-grant.db",
                 "review-authority.db", "review-host-gate.db", "review-note-transaction.db", "review-note-storage.db",
                 "release-evidence"]
        run("--import", "tsx", "--test", "--test-concurrency=1", "--test-timeout=90000", "--test-reporter=tap",
            *(f"lib/build/{name}.test.ts" for name in tests))
