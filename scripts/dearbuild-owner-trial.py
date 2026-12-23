"""Run DearBuild's sample Library trials in disposable offline Chrome on macOS."""
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import signal
import subprocess
import sys
import tempfile

UI = "app/(main)/dearbuild/"
LOOKUP = UI + "local-owner-trial.ts"
DECISION = UI + "local-decision-trial.ts"
ENTRIES = {"--interactive": LOOKUP, "--check": LOOKUP, "--decision": DECISION, "--check-decision": DECISION}
PG = Path("/opt/homebrew/opt/postgresql@17/bin")
GATE = "scripts/local-heavy-work.py"
SANDBOX = """(version 1) (allow default)
(deny network-outbound (remote ip "*:*"))
(deny network-bind (local ip "*:*"))"""


def snapshot(root, env, entry):
    # Resolve one committed tree. Do not mix it with linked checkout files or a shared index.
    git_env = dict(env, GIT_NO_LAZY_FETCH="1", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null")

    def git(*args):
        return subprocess.check_output(["/usr/bin/git", "--no-replace-objects", *args], env=git_env)

    tree = git("rev-parse", "--verify", "HEAD^{tree}").decode().strip()
    git("cat-file", "-e", tree + ":" + entry)
    print("Offline sample · source tree", tree, flush=True)
    archive = git("archive", tree, "--", "app", "lib", "prisma", "middleware.ts", "components",
                  "scripts/build/guidance-access.sql", "scripts/build/guidance-share-locks.sql",
                  "tailwind.config.ts", "package.json", "tsconfig.json")
    subprocess.run(["/usr/bin/tar", "-xf", "-"], cwd=root, input=archive, env=env, check=True)
    if any(p.is_symlink() or p.name.startswith(".env") for p in root.rglob("*")):
        sys.exit("Unexpected source link or environment file")
    # Keep even a partially started cluster inside this launcher's private directory.
    fixture = root / "lib/build/test-postgres.ts"
    source = fixture.read_text()
    prefix = 'mkdtempSync("/tmp/dearbuild-test-")'
    if source.count(prefix) != 1:
        sys.exit("Unexpected PostgreSQL fixture")
    source = source.replace(prefix, 'mkdtempSync(process.cwd() + "/pg-")')
    if entry == DECISION:
        # Keep synthetic release files and all PostgreSQL output under the same cleanup guard.
        web = root / "lib/build/serving-review-evidence.test.fixture.ts"
        release = web.read_text()
        temp = 'fs.mkdtemp("/tmp/dearbuild-serving-")'
        options = "-p 55439`"
        if release.count(temp) != 1 or source.count(options) != 1:
            sys.exit("Unexpected decision fixtures")
        web.write_text(release.replace(temp, 'fs.mkdtemp(process.cwd() + "/web-")'))
        source = source.replace(options, "-p 55439 -c log_min_error_statement=panic -c log_min_messages=panic`")
    fixture.write_text(source)


def prepare(root, node, checkout):
    mods = root / "node_modules"
    mods.mkdir()
    for src in (checkout / "node_modules").resolve(strict=True).iterdir():
        if src.name in (".prisma", ".cache", ".bin"):
            continue
        if src.name in ("prisma", "@prisma"):
            shutil.copytree(src, mods / src.name)
        else:
            (mods / src.name).symlink_to(src)
    schema = root / "prisma/schema.prisma"
    cli = mods / "prisma/build/index.js"
    for command in ("validate", "generate"):
        if root.parent != Path("/tmp").resolve() or root != Path.cwd() or not root.name.startswith("dearbuild-trial."):
            sys.exit("Expected a private trial directory")
        if re.findall(r'\bgenerator\s+\w+\s*\{[^}]*\}', schema.read_text()) != [
                'generator client {\n  provider = "prisma-client-js"\n}'] or len(re.findall(r"\bgenerator\b", schema.read_text())) != 1:
            sys.exit("Expected only the default Prisma generator")
        for path in (schema, cli, mods / "@prisma/client/generator-build/index.js", mods / "@prisma/client", mods / ".prisma/client"):
            if path.resolve() != path or path.is_symlink():
                sys.exit("Refusing linked Prisma input or output")
        node(str(cli), command, "--schema", str(schema))


def stop_cluster(root, env):
    # The fixture normally removes its own cluster. Cover interrupted setup and forced shutdown.
    for directory in root.glob("pg-??????"):
        data = directory / "db"
        pid = data / "postmaster.pid"
        if pid.exists() and pid.resolve() == pid and pid.read_text().splitlines()[1:2] == [str(data)]:
            subprocess.run([PG / "pg_ctl", "-D", data, "-m", "immediate", "-w", "stop"], env=env, check=True)


def trial(mode):
    gate = runpy.run_path(GATE)
    fd = gate["open_lock"]()
    try:
        if not gate["same_lock"](fd):
            sys.exit("Missing local setup gate")
    finally:
        os.close(fd)
    entry = ENTRIES[mode]
    interactive = mode in ("--interactive", "--decision")
    with tempfile.TemporaryDirectory(prefix="dearbuild-trial.", dir="/tmp") as directory:
        root = Path(directory).resolve(strict=True)
        dummy = "postgresql://127.0.0.1:1/dearbuild_fixture"
        env = dict(PATH=os.environ["PATH"], HOME=str(root), TMPDIR=str(root), NODE_ENV="test",
                   DEARBUILD_TRIAL_ROOT=str(root), DEARBUILD_TEST_PG_BIN=str(PG), DATABASE_URL=dummy, DIRECT_URL=dummy,
                   PRISMA_GENERATE_SKIP_AUTOINSTALL="1", CHECKPOINT_DISABLE="1", NPM_CONFIG_OFFLINE="true",
                   NEXT_TELEMETRY_DISABLED="1")
        snapshot(root, env, entry)
        command = ["node", "--v8-pool-size=2"]

        def node(*args):
            subprocess.run([*command, *args], env=env, cwd=root, check=True, timeout=180)

        checkout = Path.cwd()
        try:
            os.chdir(root)
            prepare(root, node, checkout)
            if not interactive:
                if entry == DECISION:
                    checks = [UI + "guidance-owner-journey.browser.test.ts", "lib/build/review-guidance-http.db.test.ts"]
                    inputs = [entry, UI + "local-decision-trial.test.fixture.tsx", *checks]
                else:
                    checks = [UI + "owner-lookup.browser.test.ts", UI + "owner-lookup-journey.browser.test.ts",
                              "lib/build/owner-lookup.db.test.ts"]
                    inputs = [entry, *checks]
                (root / "focused.json").write_text(json.dumps({
                    "extends": "./tsconfig.json", "include": inputs,
                    "compilerOptions": {"strict": True, "incremental": False, "noEmit": True},
                }))
                node("node_modules/typescript/bin/tsc", "-p", "focused.json")
            with subprocess.Popen([*command, "--import", "tsx", entry, mode], env=env, start_new_session=True,
                                  stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL if interactive else None) as child:
                try:
                    ready = False
                    signal.alarm(120)
                    for line in child.stdout:
                        if not ready and line.strip() == b"TRIAL_READY":
                            ready = True
                            if interactive:
                                # Only this supervisor inherited the gate. Setup has finished.
                                os.close(gate["LOCK_FD"])
                                signal.alarm(1250)
                                print("Offline sample ready. Close the trial window to finish. Limit 20 minutes.", flush=True)
                        elif not interactive:
                            sys.stdout.buffer.write(line)
                    if child.wait(timeout=12) or not ready:
                        check = "--check-decision" if entry == DECISION else "--check"
                        sys.exit(f"Trial failed. Run {check} for the headless checks.")
                finally:
                    signal.alarm(0)
                    if child.poll() is None:
                        child.terminate()
                        try:
                            child.wait(timeout=12)
                        except subprocess.TimeoutExpired:
                            os.killpg(child.pid, signal.SIGKILL)
                            child.wait()
            if not interactive:
                node("--import", "tsx", "--test", "--test-concurrency=1", "--test-reporter=tap", *checks)
        finally:
            os.chdir(checkout)
            stop_cluster(root, env)
    print("Trial closed. Temporary files removed.", flush=True)


def interrupted(signum, frame):
    raise SystemExit(128 + signum)


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in ENTRIES:
        print("Read-only sample  --interactive or --check")
        print("Offline decision rehearsal  --decision or --check-decision")
        sys.exit(0 if sys.argv[1:] in ([], ["--help"]) else 2)
    if sys.platform != "darwin":
        sys.exit("Run the owner trial on macOS")
    os.chdir(Path(__file__).resolve().parents[1])
    if not (PG / "pg_ctl").is_file() or not Path("/Applications/Google Chrome.app").is_dir():
        sys.exit("Requires local PostgreSQL 17 tools and Google Chrome")
    env = {"PATH": "/opt/homebrew/bin:/usr/bin:/bin"}
    python = [sys.executable, "-I", "-B"]
    subprocess.run([*python, GATE, "status"], env=env, check=True)
    bootstrap = """import runpy, signal, sys
launcher = runpy.run_path(sys.argv[1])
for sig in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM, signal.SIGALRM):
    signal.signal(sig, launcher["interrupted"])
launcher["trial"](sys.argv[2])"""
    os.execve(sys.executable, [*python, GATE, "run", "typecheck", "/usr/bin/nice", "-n", "18",
                               "/usr/bin/sandbox-exec", "-p", SANDBOX, *python, "-c", bootstrap,
                               str(Path(__file__).resolve()), sys.argv[1]], env)
