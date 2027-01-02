"""Destructive cases run only on disposable trees. No live credentials or SSH."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch, Mock

ROOT = Path(__file__).resolve().parents[1]
SHELL = (ROOT / "deploy-local-build.sh").read_text()


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


slot = load("deploy-slot")
deps = load("deploy-deps")
live = load("deploy-live-check")
prebuild = load("deploy-prebuild")
web = load("web-slot")
space = load("deploy-local-space")


def write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(data)
    return path


class Incremental(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="estio-release-test.")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.enterContext(contextlib.chdir(self.root))
        self.active = self.root / "estio-app-blue"
        write(self.active / "index", "live")
        Path("estio-app").symlink_to(self.active)
        write(".deploy-state/current-release.json", '{"slot":"blue","revision":"rev"}')
        self.target, self.stage = slot.inactive(self.root, "green", "rev")
        write(self.target / "index", "previous")

    def test_refuse_live_target_link_stale_revision_and_swapped_live_identity(self):
        for color, rev in (("blue", "rev"), ("green", "stale"), ("../", "rev")):
            with self.assertRaises((ValueError, RuntimeError)):
                slot.inactive(self.root, color, rev)
        self.stage.symlink_to(self.active)
        with self.assertRaises(RuntimeError):
            slot.inactive(self.root, "green", "rev")
        self.stage.unlink()
        Path("estio-app").unlink()
        Path("estio-app").symlink_to(self.target)
        with self.assertRaises(RuntimeError):
            slot.inactive(self.root, "green", "rev")

    def test_unowned_staging_directory_is_preserved(self):
        note = write(self.stage / "note", "keep")
        with self.assertRaises(RuntimeError):
            slot.prepare(self.target, self.stage)
        self.assertEqual(note.read_text(), "keep")

    def test_interrupted_upload_does_not_replace_either_slot(self):
        slot.prepare(self.target, self.stage)
        write(self.stage / ".next/BUILD_ID", "wrong")
        with self.assertRaises(RuntimeError):
            slot.promote(self.target, self.stage, "new", "hash", False)
        slot.prepare(self.target, self.stage)
        self.assertEqual(list(self.stage.iterdir()), [])
        self.assertEqual((self.target / "index").read_text(), "previous")
        self.assertEqual((self.active / "index").read_text(), "live")

    def test_real_transfer_removes_stale_files_without_hardlinks_or_local_secrets(self):
        src = self.root / "src"
        for name in ("package.json", "package-lock.json", "scripts/deploy-deps.py",
                     "scripts/setup-log-rotation.sh", ".next/server/page.js", ".next/static/main.js"):
            write(src / name, "same")
            write(self.target / name, "same")
        write(src / ".next/BUILD_ID", "new")
        write(src / ".next/estio-source.sha256", "hash")
        write(self.target / "stale.js", "gone")
        for path in (src, self.target):
            write(path / ".env.prod", "synthetic")
            write(path / ".next/cache/webpack/pack", "cached")
            write(path / ".next/cache/.rscinfo", "synthetic")
            write(path / ".next/estio-published", "old")
            write(path / "node_modules/example", "installed" if path == self.target else "local")
            os.utime(write(path / "change", "aaa" if path == self.target else "bbb"), (10, 10))
        write(self.target / ".estio-deps.json", "{}")
        slot.prepare(self.target, self.stage)
        # Exercise the actual command, with the transport replaced by a local receiver.
        remote = write("remote", '#!/bin/sh\nshift\nexec "$@"\n')
        remote.chmod(0o700)
        command = SHELL[SHELL.index("rsync -acz"):SHELL.index("release_time upload_complete")]
        command = command.replace("python3 scripts/deploy-ssh.py $SSH_OPTS", str(remote.absolute())).replace("198>&-", "")
        subprocess.run(["bash", "-ec", 'COPY_ARGS=("--copy-dest=$TARGET_DIR")\n'+command], cwd=src,
                       env={**os.environ, "TARGET_DIR":str(self.target), "SERVER":"local"}, check=True)
        self.assertFalse((self.stage / ".env.prod").exists())
        self.assertFalse((self.stage / ".next/cache").exists())
        self.assertEqual((self.stage / "change").read_text(), "bbb")
        self.assertFalse((self.stage / "stale.js").exists())
        self.assertFalse((self.stage / "package.json").samefile(self.target / "package.json"))
        with self.assertRaises(RuntimeError):
            slot.promote(self.target, self.stage, "new", "bad", False)
        slot.promote(self.target, self.stage, "new", "hash", False)
        self.assertEqual((self.target / "node_modules/example").read_text(), "installed")
        self.assertEqual((self.active / "index").read_text(), "live")

    def test_cold_warm_changed_inputs_and_corrupt_dependency(self):
        for name in ("package.json", "package-lock.json", "prisma/schema.prisma", "scripts/deploy-deps.py"):
            write(name, "{}")
        def install(command, check):
            if command == deps.INSTALL:
                write("node_modules/pkg/run.js", "good")
        with patch.object(deps.subprocess, "check_output", return_value="v1") as version, \
             patch.object(deps.subprocess, "run", side_effect=install) as run:
            def ensure(reuse):
                run.reset_mock()
                deps.ensure("6.19.0")
                self.assertEqual([x.args[0][0] for x in run.mock_calls], ["npx"] if reuse else ["npm","npx"])
            ensure(False)
            ensure(True)
            write("node_modules/pkg/run.js", "evil")
            ensure(False)
            write("package-lock.json", "changed")
            ensure(False)
            write("prisma/schema.prisma", "changed")
            ensure(False)
            version.return_value = "v2"
            ensure(False)
            write(".estio-deps.json", "partial")
            ensure(False)
            run.side_effect = subprocess.CalledProcessError(1, ["npx"])
            with self.assertRaises(subprocess.CalledProcessError):
                deps.ensure("6.19.0")
            self.assertFalse(deps.STAMP.exists())

    def test_cache_survives_only_compatible_completed_release(self):
        def seed():
            write(".next/BUILD_ID", "old")
            write(".next/cache/.previewinfo", "discard")
            write(".next/cache/.rscinfo", "synthetic")
            write(prebuild.STAMP, "key")
            return write(".next/cache/webpack/pack", "cache")
        pack = seed()
        self.assertTrue(prebuild.prepare("key", False))
        self.assertTrue(pack.exists())
        self.assertEqual(Path(".next/cache/.rscinfo").read_text(), "synthetic")
        self.assertFalse(Path(".next/cache/.previewinfo").exists())
        self.assertFalse(Path(".next/BUILD_ID").exists())
        self.assertFalse(prebuild.prepare("key", False))  # aborted build
        self.assertFalse(pack.exists())
        seed()
        self.assertFalse(prebuild.prepare("other", False))
        self.assertFalse(Path(".next/cache/.rscinfo").exists())
        self.assertFalse(pack.exists())
        seed()
        self.assertFalse(prebuild.prepare("key", True))
        self.assertFalse(pack.exists())

    def test_cache_refuses_linked_rsc_metadata_even_on_cold_cleanup(self):
        external = write("external", "keep")
        write(prebuild.STAMP, "key")
        Path(".next/cache/.rscinfo").symlink_to(external.resolve())
        for cold in (False, True):
            with self.assertRaises(RuntimeError):
                prebuild.prepare("key", cold)
        self.assertEqual(external.read_text(), "keep")

    def test_small_release_mac_keeps_only_client_webpack_cache(self):
        subprocess.run(["node", "-e", """
const assert = require("node:assert/strict")
const webpack = require("./next.config.js").webpack
const os = require("node:os")
const cache = (isServer, dev=false) => webpack({cache: {}, resolve: {}, module:{rules:[]}}, {isServer, dev}).cache
delete process.env.ESTIO_SKIP_WEBPACK_CACHE
process.env.ESTIO_RELEASE_BUILD = '1'
os.totalmem = () => 8 * 1024 ** 3
assert.equal(cache(true), false)
assert.deepEqual(cache(false), {})
assert.deepEqual(cache(true, true), {})
os.totalmem = () => 16 * 1024 ** 3
assert.deepEqual(cache(true), {})
process.env.ESTIO_SKIP_WEBPACK_CACHE = '1'
assert.equal(cache(false), false)
"""], cwd=ROOT, check=True)

    def test_failed_build_drops_overlay_and_does_not_certify(self):
        write(".env.prod", "synthetic")
        with patch.object(prebuild, "compiler_key", return_value="key"), \
             patch.object(prebuild.subprocess, "check_output", side_effect=["release/studio-go-live",b"input"]), \
             patch.object(prebuild.subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["next"])):
            with self.assertRaises(subprocess.CalledProcessError):
                prebuild.build()
        self.assertFalse(Path(".env.production.local").exists())
        self.assertFalse(prebuild.STAMP.exists())

    def test_public_signal_requires_both_current_builds_and_health(self):
        data = {"health":b'{"status":"ok"}', "version":b'{"buildId":"new"}', "sign-in":b'<script>new</script>'}
        def verify():
            return live.verified("new", lambda url:data[url.split("/")[-1]])
        self.assertTrue(verify())
        for key in data:
            with patch.dict(data, {key:b'{}'}):
                self.assertFalse(verify())
        self.assertLess(SHELL.index("deploy-guard.py publish"), SHELL.index("scripts/deploy-live-check.py"))
        self.assertLess(SHELL.index("scripts/deploy-live-check.py"), SHELL.index("mark_rollout saved"))

    def test_disk_shortfall_does_not_hold_a_prebuilt_release(self):
        # Exercise the reported incident and a degraded Companion separately.
        for free in (29_266_255_872, 19_000_000_000, space.DEFAULT_MAC_HEADROOM):
            output = io.StringIO()
            with patch.object(sys, "argv", ["report", "--prebuilt"]), \
                 patch.object(space.shutil, "disk_usage", return_value=Mock(free=free)), \
                 patch.object(space, "inventory") as inventory, \
                 patch.object(space, "cache_cleanup") as cleanup, contextlib.redirect_stdout(output):
                self.assertIsNone(space.main())
            inventory.assert_not_called()
            cleanup.assert_not_called()
            self.assertEqual("Mac disk advisory" in output.getvalue(), free < space.DEFAULT_MAC_HEADROOM)
            if free < space.DEFAULT_MAC_HEADROOM:
                self.assertIn(str(space.DEFAULT_MAC_HEADROOM - free), output.getvalue())

    def test_release_selects_report_only_for_prebuilt_upload(self):
        selection = SHELL[SHELL.index("SPACE_ARGS="):SHELL.index("if ! python3 scripts/deploy-local-space.py")]
        for build, expected in (("", "--limit 8 --reclaim-cache --quick"), ("verified", "--prebuilt")):
            result = subprocess.check_output(["bash", "-ec", selection + 'echo "${SPACE_ARGS[@]}"'],
                                             env={"DEPLOY_PREBUILT_BUILD_ID": build}, text=True)
            self.assertEqual(result.strip(), expected)
        self.assertIn('if ! python3 scripts/deploy-local-space.py "${SPACE_ARGS[@]}"', SHELL)
        self.assertLess(SHELL.index('cat .next/estio-source.sha256'), SHELL.index('release_time upload_start'))

    def test_memory_wait_has_a_deadline_and_preserves_threshold(self):
        info = Mock()
        low = "MemTotal: 4000000 kB\nMemAvailable: 786431 kB"
        high = low.replace("786431", "786432")
        with patch.object(web.time, "sleep") as pause:
            info.read_text.side_effect = [low, high]
            web.wait_for_memory(info)
            pause.assert_called_once_with(5)
            info.read_text.side_effect = [low]*13
            with self.assertRaises(SystemExit):
                web.wait_for_memory(info)
            self.assertEqual(pause.call_count, 13)


if __name__ == "__main__":
    unittest.main()
