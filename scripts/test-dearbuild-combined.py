"""Run under local-heavy-work.py run typecheck. Exercise the committed candidate only."""
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import sys

git = ["git", "--no-replace-objects"]
os.environ["GIT_NO_LAZY_FETCH"] = "1"
head = subprocess.check_output([*git, "rev-parse", "HEAD"], text=True).strip()
node = Path(shutil.which("node")).resolve(strict=True)
pg = Path("/opt/homebrew/opt/postgresql@17/bin").resolve(strict=True)
modules = Path("node_modules").resolve(strict=True)
print("Candidate", head, flush=True)

previous = {
    "legacy": "3b7c7ee7fc82eb4fe9981f46b9e0e580f4e19221",
    "pre-association": "27174f29475c575e257e39a42fc0638864f5ca64",
    "pre-launch": "1897d7f3b3e794a525d48cfcc30c821c78dc5979",
    "pre-consent": "85a7e224256218be3ef5370099b8d7306b19e80d",
}
suites = [
    "app/(main)/admin/platform-entry.test.ts", "scripts/caddyfile-contract.test.mjs",
    "scripts/combined-release.contract.test.cjs",
    "tests/dearbuild-ingress/classification.test.ts",
    "tests/dearbuild-ingress/delivery/capture-reopen.browser.test.ts",
    "tests/dearbuild-ingress/delivery/saved-pin.browser.test.ts",
    "app/(main)/dearbuild/*.test.ts", "tests/dearbuild-picker/*.browser.test.ts",
    "tests/dearbuild-capture/*.browser.test.ts", "lib/build/*.test.ts",
    "scripts/build/*.test.ts", "scripts/build/projects/*.test.ts", "scripts/deploy-review-admission.db.test.ts",
    "lib/auth/dearbuild-product-routing.test.ts", "lib/auth/host-brand.test.ts", "lib/auth/association-ingress.test.ts",
    "lib/auth/host-routing-policy.test.ts", "lib/auth/estio-public-site-policy.test.ts",
    "lib/website-redirects/editor-path.test.ts", "lib/website-redirects/policy.test.ts",
    "lib/website/action-authority.test.ts", "lib/website/knowledge-publication.test.tsx",
    "components/app-shell/app-shell.test.ts", "app/(main)/settings/integrations/whatsapp/whatsapp-routes.contract.test.ts",
    "lib/studio/library-search-policy.test.ts", "app/(main)/studio/_components/library-browse.test.tsx",
    "app/(main)/studio/_components/library-auto-enrich.test.ts",
]
# The listener fixture compiles its own small Next application. Run it explicitly.
listener = "tests/dearbuild-association/runtime.test.ts"
if listener in sys.argv[1:]:
    suites.append(listener)
with tempfile.TemporaryDirectory(dir="/tmp", prefix="dearbuild-suite.") as folder:
    root = Path(folder).resolve(strict=True)
    archive = subprocess.check_output([*git, "archive", head, "--", "tests/dearbuild-*", "lib", "app",
        "components", "prisma", "scripts", "package.json", "tsconfig.json", "documentation", "middleware.ts",
        "instrumentation.ts", "deploy-local-build.sh", "Caddyfile", "design/taste/form", "next.config.js", "tailwind.config.ts"])
    subprocess.run(["tar", "-xf", "-"], cwd=root, input=archive, check=True)
    (root / "public").symlink_to(Path("public").resolve(strict=True))
    (root / "home").mkdir()
    deps = root / "node_modules"
    deps.mkdir()
    for src in modules.iterdir():
        if src.name in (".prisma", ".cache"):
            continue
        if src.name in ("prisma", "@prisma"):
            shutil.copytree(src, deps / src.name)
        else:
            (deps / src.name).symlink_to(src)

    dummy = "postgresql://127.0.0.1:1/dearbuild_fixture"
    env = dict(PATH=f"{node.parent}:/usr/bin:/bin", HOME=str(root / "home"), TMPDIR=str(root),
               NODE_ENV="test", DATABASE_URL=dummy, DIRECT_URL=dummy, DEARBUILD_TEST_PG_BIN=str(pg),
               CHECKPOINT_DISABLE="1", PRISMA_GENERATE_SKIP_AUTOINSTALL="1", NPM_CONFIG_OFFLINE="true",
               NEXT_TELEMETRY_DISABLED="1", GIT_NO_LAZY_FETCH="1", DEARBUILD_TEST_SOURCE=str(Path.cwd()))
    cli = deps / "prisma/build/index.js"
    for label, revision in [*previous.items(), ("current", head)]:
        schema = root / "prisma/schema.prisma"
        output = deps / ".prisma/client"
        source = subprocess.check_output([*git, "show", revision + ":prisma/schema.prisma"], text=True)
        generator = 'generator client {\n  provider = "prisma-client-js"\n}'
        if re.findall(r'\bgenerator\s+\w+\s*\{[^}]*\}', source) != [generator] or source.count('generator ') != 1:
            raise SystemExit("Require the sole default Prisma generator")
        if label != "current":
            schema, output = root / (label + ".prisma"), root / (label + "-client")
            source = source.replace(generator, generator[:-1] + f'  output = "./{output.name}"\n}}')
            schema.write_text(source)
            env["DEARBUILD_TEST_" + label.upper().replace("-", "_") + "_CLIENT"] = str(output)
        for command in ("validate", "generate"):
            for path in (cli, schema, output, deps / "@prisma/client", deps / "@prisma/client/generator-build/index.js"):
                if not path.is_relative_to(root) or path.resolve() != path or path.is_symlink():
                    raise SystemExit("Linked Prisma input or output")
            if schema.read_text() != source:
                raise SystemExit("Unexpected Prisma schema")
            subprocess.run([node, cli, command, "--schema", schema], cwd=root, env=env, check=True)
    files = []
    for pattern in suites:
        matches = sorted(root.glob(pattern))
        if not matches:
            raise SystemExit("Missing suite " + pattern)
        files.extend(str(p.relative_to(root)) for p in matches)
    if sys.argv[1:]:
        requested = set(sys.argv[1:])
        if not requested.issubset(files):
            raise SystemExit("Unknown test files: " + ", ".join(sorted(requested.difference(files))))
        files = [test for test in files if test in requested]
        print("Focused rerun", len(files), "files", *files, sep="\n", flush=True)
    else:
        print("Combined tests", len(files), "files", flush=True)
    with subprocess.Popen([node, "--import", "tsx", "--test", "--test-concurrency=1", "--test-reporter=tap", *files],
                          env=env, cwd=root, stdout=subprocess.PIPE, text=True) as tests:
        no_skips = False
        for line in tests.stdout:
            print(line, end="", flush=True)
            if line.strip() == "# skipped 0":
                no_skips = True
        if tests.wait() or not no_skips:
            raise SystemExit("Combined checks require all tests to pass without skips")
