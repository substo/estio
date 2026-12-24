"""Rehearse the full application build and private DearBuild listener on this Mac."""
from pathlib import Path
import base64
import os
import shutil
import subprocess
import tempfile

os.umask(0o077)
run = subprocess.run
node = Path(shutil.which("node") or "/opt/homebrew/bin/node").parent
dependencies = Path("node_modules").resolve(strict=True)
head = subprocess.check_output(["git", "rev-parse", "--verify", "HEAD"], text=True).strip()
print("Testing committed candidate", head, flush=True)
run(["python3", "-B", "scripts/worktree-budget.py", "1", "--volume", "/private/tmp",
     "--per-task", str(12 * 1024**3)], check=True)
run(["python3", "-B", "scripts/local-heavy-work.py", "status"], check=True)

# Avoid loading checkout environment files, private package credentials or a
# shared generated client. This archive can never supply a release artifact.
with tempfile.TemporaryDirectory(dir="/private/tmp", prefix="dearbuild-build.") as folder:
    root = Path(folder)
    src = root / "src"
    for directory in [src, root / "home", root / "tmp"]:
        directory.mkdir(mode=0o700)
    env = dict(PATH=f"{node}:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
               HOME=str(root / "home"), TMPDIR=str(root / "tmp"),
               NODE_ENV="production", NPM_CONFIG_OFFLINE="true", CHECKPOINT_DISABLE="1",
               PRISMA_GENERATE_SKIP_AUTOINSTALL="1", NEXT_TELEMETRY_DISABLED="1", ESTIO_SKIP_WEBPACK_CACHE="1",
               DATABASE_URL="postgresql://127.0.0.1:1/isolated", DIRECT_URL="postgresql://127.0.0.1:1/isolated",
               REDIS_URL="redis://127.0.0.1:1", CLERK_SECRET_KEY="sk_test_synthetic_no_access",
               NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_test_" + base64.b64encode(b"clerk.dearbuild.invalid$").decode())
    paths = ("app components components.json config config.ts design instrumentation.ts lib middleware.ts "
             "next.config.js package-lock.json package.json postcss.config.js prisma public scripts studio "
             "tailwind.config.ts tsconfig.json types utils documentation tests/dearbuild-built").split()
    with tempfile.TemporaryFile(dir=root) as archive:
        run(["git", "archive", head, "--", *paths], stdout=archive, check=True)
        archive.seek(0)
        run(["tar", "-xf", "-"], cwd=src, stdin=archive, check=True)
    modules = src / "node_modules"
    run(["cp", "-cR", dependencies, modules], check=True)
    nested = modules / "node_modules"
    if nested.is_symlink():
        nested.unlink()
    for path in [modules, modules / "prisma", modules / "@prisma/client", modules / ".prisma",
                 modules / ".prisma/client", src / "prisma/schema.prisma"]:
        if path.resolve() != path:
            raise RuntimeError("Unexpected linked Prisma input or output")
    if (modules / ".prisma/client").exists():
        shutil.rmtree(modules / ".prisma/client")
    run(["node", "node_modules/prisma/build/index.js", "generate", "--schema", "prisma/schema.prisma"],
        cwd=src, env=env, check=True)
    # Preview the committed candidate against local Git only. This branch may
    # differ from production. Keep the synthetic trail out of the web build.
    base = run(["git", "--no-lazy-fetch", "--no-replace-objects", "rev-parse", "--verify", "--quiet",
                "refs/heads/release/studio-go-live"], capture_output=True, text=True)
    run(["node", "--conditions=react-server", "--import", "tsx", "tests/dearbuild-built/work-preview.ts",
         str(Path.cwd()), head, base.stdout.strip() if base.returncode == 0 else ""],
        cwd=src, env=env, check=True)
    # npm run build acquires the Mac gate itself. Only reacquire after exit.
    run(["nice", "-n", "15", "npm", "run", "build"], cwd=src, env=env, check=True)
    graph = run(["node", "scripts/build/source-graph.cjs", "--json"], cwd=src, env=env, check=True, capture_output=True)
    import json
    digest = json.loads(graph.stdout)["digest"].encode()
    def contains_graph(directory):
        return any(digest in chunk.read_bytes() for chunk in (src / ".next" / directory).rglob("*.js"))
    if not contains_graph("server") or contains_graph("static"):
        raise RuntimeError("Expected the matching architecture snapshot in server chunks only")
    print("Server-only source graph matches the agent command", flush=True)
    env["NODE_ENV"] = "test"
    run(["python3", "-B", "scripts/local-heavy-work.py", "run", "typecheck", "node", "--import", "tsx",
         "--test", "--test-concurrency=1", "tests/dearbuild-built/relay.smoke.ts",
         "tests/dearbuild-built/task.smoke.ts"], cwd=src, env=env, check=True)
