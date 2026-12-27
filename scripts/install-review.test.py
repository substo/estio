"""First-install rehearsal with a disposable filesystem and no server connection."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest


module = runpy.run_path(str(Path(__file__).with_name("install-review.py")))
install, digest, unpack = (module[key] for key in ("install", "digest", "unpack"))
names = module["NAMES"]


class Setup(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.base = self.root / "usr/local/lib/estio"
        self.base.mkdir(parents=True)
        self.bundle = self.base.parent / "dearbuild-review"
        self.files = {name: b"# example\n" for name in names}
        self.guard = self.base / "deploy-guard.py"
        self.guard.write_bytes(b"keep")

    def apply(self, verify=lambda: None):
        return install(self.root, self.files, verify, apply=True)

    def test_preview_install_and_repeat_leave_guard_and_access_unchanged(self):
        self.assertEqual(install(self.root, self.files, lambda: None), list(names))
        self.assertEqual(list(self.base.iterdir()), [self.guard])
        self.assertFalse(self.bundle.exists())
        self.assertEqual(self.apply(), list(names))
        self.assertEqual(self.apply(), [])
        self.assertEqual(self.guard.read_bytes(), b"keep")
        for name in names:
            bundle = name == "session.cjs"
            path = (self.bundle if bundle else self.base) / name
            self.assertEqual(path.stat().st_mode & 0o777, 0o644 if bundle else 0o600)
            self.assertEqual(path.read_bytes(), self.files[name])
        self.assertEqual({p.name for p in self.root.iterdir()}, {"usr"})

    def test_conflict_checked_before_first_write(self):
        existing = self.base / names[-1]
        existing.write_bytes(b"another version")
        existing.chmod(0o600)
        with self.assertRaises(RuntimeError):
            self.apply()
        self.assertEqual(existing.read_bytes(), b"another version")
        self.assertFalse((self.base / names[0]).exists())

    def test_lease_loss_stops_before_launcher_and_rechecks_prior_files_on_resume(self):
        def verify():
            if (self.bundle / "session.cjs").exists():
                raise RuntimeError("lease lost")
        with self.assertRaisesRegex(RuntimeError, "lease lost"):
            self.apply(verify)
        self.assertFalse((self.base / "review-operator.py").exists())
        self.assertEqual(self.apply(), ["review-operator.py"])

    def test_no_enrolled_install_or_redirected_bundle(self):
        material = self.root / "etc/estio/dearbuild-review"
        material.mkdir(parents=True)
        with self.assertRaises(RuntimeError):
            self.apply()
        material.rmdir()
        self.bundle.symlink_to(self.base)
        with self.assertRaises(RuntimeError):
            self.apply()
        self.assertEqual(list(self.base.iterdir()), [self.guard])

    def test_cannot_replace_target_that_arrives_after_preflight(self):
        path = self.base / names[0]
        def race():
            if not path.exists():
                path.write_bytes(b"keep")
        with self.assertRaises(FileExistsError):
            self.apply(race)
        self.assertEqual(path.read_bytes(), b"keep")
        self.assertEqual(set(self.base.iterdir()), {path, self.guard})

    def test_stop_if_enrollment_starts_during_installation(self):
        def verify():
            if (self.base / names[0]).exists():
                (self.root / "var/lib/estio/review-approvals").mkdir(parents=True)
        with self.assertRaises(RuntimeError):
            self.apply(verify)
        self.assertFalse((self.base / names[1]).exists())

    def test_wrong_digest_extra_path_and_invalid_source_are_refused(self):
        files = {name: "pass" for name in names}
        def encode():
            return json.dumps(dict(files=files, source="a"*40, guard="b"*64)).encode()
        raw = encode()
        self.assertEqual(unpack(raw, digest(raw))[0], "a"*40)
        with self.assertRaises(RuntimeError):
            unpack(raw + b" ", digest(raw))
        files["../bad"] = "pass"
        with self.assertRaises(RuntimeError):
            unpack(encode(), digest(encode()))
        del files["../bad"]
        files["review-session.py"] = "bad syntax"
        with self.assertRaises(SyntaxError):
            unpack(encode(), digest(encode()))


if __name__ == "__main__":
    unittest.main()
