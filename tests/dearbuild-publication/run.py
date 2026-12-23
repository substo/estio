"""Run from the task checkout under scripts/local-heavy-work.py run typecheck."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

suite = "tests/dearbuild-publication"
node = Path(shutil.which("node")).resolve(strict=True)
deps = (Path.home() / "Projects/Estio-release/node_modules").resolve(strict=True)
pg = Path("/opt/homebrew/opt/postgresql@17/bin").resolve(strict=True)
tree = subprocess.check_output(["git", "write-tree"], text=True).strip()
print("Staged tree", tree, flush=True)

with tempfile.TemporaryDirectory(prefix="dearbuild-suite.", dir="/tmp") as directory:
    root = Path(directory).resolve(strict=True)
    archive = subprocess.check_output(["git", "archive", tree, "--", suite, "lib", "prisma",
                                       "scripts/build/guidance-share-locks.sql", "tsconfig.json", "package.json"])
    subprocess.run(["tar", "-xf", "-", "-C", root], input=archive, check=True)
    os.chdir(root)
    mods = root / "node_modules"
    mods.mkdir()
    for src in deps.iterdir():
        if src.name in (".prisma", ".cache", ".bin"):
            continue
        if src.name in ("prisma", "@prisma"):
            shutil.copytree(src, mods / src.name)
        else:
            (mods / src.name).symlink_to(src)

    (root / "home").mkdir()
    url = "postgresql://127.0.0.1:1/dearbuild_fixture"
    env = dict(PATH=f"{node.parent}:/usr/bin:/bin", HOME=str(root / "home"), TMPDIR=str(root),
               NODE_ENV="test", DATABASE_URL=url, DIRECT_URL=url, DEARBUILD_TEST_PG_BIN=str(pg),
               CHECKPOINT_DISABLE="1", PRISMA_GENERATE_SKIP_AUTOINSTALL="1", NPM_CONFIG_OFFLINE="true",
               NEXT_TELEMETRY_DISABLED="1", NODE_OPTIONS=f"--require {root}/{suite}/offline.cjs")

    def run(*args, **options):
        return subprocess.run([node, *args], env=env, check=True, **options)

    schema = root / "prisma/schema.prisma"
    cli = mods / "prisma/build/index.js"
    for command in ("validate", "generate"):
        if root.parent != Path("/tmp").resolve() or root != Path.cwd() or not root.name.startswith("dearbuild-suite."):
            raise SystemExit("Unsafe directory")
        for path in (schema, cli, mods / "@prisma/client/generator-build/index.js", mods / "@prisma/client",
                     mods / ".prisma/client"):
            if path.resolve() != path or path.is_symlink():
                raise SystemExit("Linked Prisma input or output")
        source = schema.read_text()
        if re.findall(r'\bgenerator\s+\w+\s*\{[^}]*\}', source) != [
                'generator client {\n  provider = "prisma-client-js"\n}'] or len(re.findall(r"\bgenerator\b", source)) != 1:
            raise SystemExit("Require the sole default client generator")
        run(cli, command, "--schema", schema)

    checks = ["review-publication-admission.db", "serving-review-evidence.db", "review-guidance-owner.db",
              "review-launch.db", "review-reserved-note.db"]
    tests = [f"lib/build/{name}.test.ts" for name in checks]
    Path("focused.json").write_text(json.dumps({
        "extends": "./tsconfig.json", "compilerOptions": {"incremental": False, "noEmit": True, "strict": True},
        "include": [f"{suite}/*.ts", *tests],
    }))
    run("node_modules/typescript/bin/tsc", "-p", "focused.json", "--pretty", "false")
    with Path("results.tap").open("w+") as log:
        try:
            run("--import", "tsx", "--test", "--test-concurrency=1", "--test-timeout=90000",
                "--test-reporter=tap", f"{suite}/cutover.test.ts", f"{suite}/restore.test.ts", *tests, stdout=log)
        finally:
            log.seek(0)
            report = log.read()
            print(report, flush=True)
        if "# skipped 0" not in report.splitlines():
            raise SystemExit("Require zero skips")
