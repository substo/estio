"""Run under local-heavy-work.py from a committed checkout. See the 2.7e3a operator note."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

release = "6c601eb026f7f6a8135c8b528bab2b7ccb71accd"
audit = "70db2cf203898d841aa44207b1599b82fe2568f6"
test = "tests/dearbuild-owner/reader-restore.test.ts"
git = ["git", "--no-replace-objects"]
os.environ["GIT_NO_LAZY_FETCH"] = "1"
head = subprocess.check_output([*git, "rev-parse", "HEAD"], text=True).strip()
print("Testing committed sources", head, flush=True)

# Compare only the named reader implementations. Never launch an older application or script.
readers = (
    "contract store workspace-view product-identity product-identity-store product-links.server "
    "product-memory product-memory-store subject-briefing briefing-search briefing-work agent-briefing briefing-preview"
)
changed = subprocess.check_output(
    [*git, "diff", "--no-ext-diff", "--name-only", audit, head, "--",
     "prisma/schema.prisma", *(f"lib/build/{name}.ts" for name in readers.split())], text=True)
if changed:
    print("Earlier reader comparison unverified. Changed since", audit, changed, flush=True)
else:
    print("Reader sources and schema match", audit, flush=True)

with tempfile.TemporaryDirectory(dir="/tmp", prefix="dearbuild-suite.") as folder:
    root = Path(folder).resolve(strict=True)
    if root.parent != Path("/tmp").resolve() or not root.name.startswith("dearbuild-suite."):
        raise SystemExit("Expected a private temporary directory")
    archive = subprocess.check_output([*git, "archive", head, "--", "lib", "app/api/build", "prisma",
                                       "package.json", "tsconfig.json", test])
    subprocess.run(["tar", "-xf", "-"], cwd=root, input=archive, check=True)
    prior = subprocess.check_output([*git, "show", release + ":lib/build/contract.ts"])
    (root / "lib/build/prior-reader.ts").write_bytes(prior)
    schema = subprocess.check_output([*git, "show", release + ":prisma/schema.prisma"], text=True)
    provider = 'provider = "prisma-client-js"'
    if schema.count(provider) != 1:
        raise SystemExit("Unexpected legacy generator")
    (root / "legacy.prisma").write_text(schema.replace(provider, provider + '\n  output = "./legacy-client"'))

    modules = root / "node_modules"
    modules.mkdir()
    for src in (Path.home() / "Projects/Estio-release/node_modules").iterdir():
        if src.name in (".prisma", ".cache"):
            continue
        if src.name in ("prisma", "@prisma"):
            shutil.copytree(src, modules / src.name)
        else:
            (modules / src.name).symlink_to(src)

    dummy = "postgresql://127.0.0.1:1/dearbuild_fixture"
    env = dict(PATH=os.environ["PATH"], HOME=str(root), NODE_ENV="test", DATABASE_URL=dummy, DIRECT_URL=dummy,
               DEARBUILD_TEST_PG_BIN="/opt/homebrew/opt/postgresql@17/bin", PRISMA_GENERATE_SKIP_AUTOINSTALL="1",
               CHECKPOINT_DISABLE="1", npm_config_offline="true")

    def node(*args):
        subprocess.run(["node", "--v8-pool-size=2", *args], cwd=root, env=env, check=True)

    for name in ("legacy.prisma", "prisma/schema.prisma"):
        for path in (name, "node_modules/prisma/build/index.js", "node_modules/@prisma/client",
                     "node_modules/.prisma/client", "legacy-client"):
            if (root / path).resolve() != root / path:
                raise SystemExit("Refusing linked Prisma path")
        node("node_modules/prisma/build/index.js", "generate", "--schema", name)

    checks = [test, "lib/build/new-conversation-briefing.db.test.ts"]
    node("--import", "tsx", "--test", "--test-concurrency=1", "--test-reporter=tap", *checks)
    (root / "focused.json").write_text(json.dumps({
        "extends": "./tsconfig.json", "include": [*checks, "lib/build/prior-reader.ts"],
        "compilerOptions": {"strict": True, "incremental": False, "noEmit": True},
    }))
    node("node_modules/typescript/bin/tsc", "-p", "focused.json")
