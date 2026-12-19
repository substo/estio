import importlib.util
from pathlib import Path
import tempfile
import json
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('slot', Path(__file__).with_name('web-slot.py'))
slot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(slot)


class SlotTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.state = self.root / ".deploy-state"
        self.state.mkdir()
        (self.state / "current-release.json").write_text('{"slot":"green","buildId":"new","token":"first"}')
        (self.state / "current-deploy-token").write_text("first")
        for lock in ("deployment.lock", "operation-drain.lock"):
            (self.state / lock).touch()
        self.release = self.root / "estio-app-green"
        (self.release / ".next").mkdir(parents=True)
        (self.release / ".next/BUILD_ID").write_text("new")
        (self.root / "estio-app").symlink_to(self.release)
        self.caddy = self.root / "Caddyfile"
        self.caddy.write_text("reverse_proxy localhost:3002")

    def test_guard(self):
        def allowed(old="blue", token="first"):
            return slot.current(old, token, self.root, self.caddy)
        self.assertTrue(allowed())
        self.assertFalse(allowed("green"))
        self.assertFalse(allowed(token="stale"))
        self.caddy.write_text("reverse_proxy localhost:3002\nreverse_proxy localhost:3001")
        self.assertFalse(allowed())
        self.caddy.write_text("reverse_proxy localhost:3002")
        (self.release / ".next/BUILD_ID").write_text("other")
        self.assertFalse(allowed())

    def test_admission_checks_fresh_two_sample_proof_and_matching_token(self):
        info = self.root / "meminfo"
        info.write_text("MemTotal: 4000000 kB\nMemAvailable: 1000000 kB")
        report = self.root / "report.json"
        def check():
            slot.admission(self.root, report, info)
        check()  # No protocol before its first release.
        legacy = self.release / ".next/legacy-crm"
        legacy.touch()
        with self.assertRaises(SystemExit):
            check()
        legacy.unlink()
        (self.release / "scripts/health").mkdir(parents=True)
        (self.release / "scripts/health/rollout.ts").touch()
        revision = "a"*40
        manifest = {"revision":revision,"slot":"green","token":"first"}
        (self.state / "current-release.json").write_text(json.dumps(manifest))
        for step in ("start","published","saved","drained"):
            slot.record_step("green","first",revision,step,state=self.state)
        path = self.state / "rollout-green.json"
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        record = json.loads(path.read_text())
        with self.assertRaises(ValueError):
            slot.record_step("green","obsolete",revision,"aborted",state=self.state)
        now = int(time.time()*1000)
        sample = dict(at=now,release=dict(slot="green",revision=revision[:8]),
                      rollout=dict(slot="green",revision=revision[:8],passes=2,steps=record["steps"]))
        def save(value):
            report.write_text(json.dumps({"latest":value}))
        save(sample)
        check()
        for invalid in [dict(at=now-660000), dict(at=now+60000), dict(release=None),
                        dict(rollout={**sample["rollout"],"passes":1}),
                        dict(rollout={**sample["rollout"],"steps":{}})]:
            save({**sample,**invalid})
            with self.assertRaises(SystemExit):
                check()
        save(sample)
        path.write_text(json.dumps({**record,"token":"other"}))
        with self.assertRaises(SystemExit):
            check()
        path.write_text(json.dumps(record))
        info.write_text("MemTotal: 4000000 kB\nMemAvailable: 100000 kB")
        with self.assertRaises(SystemExit):
            check()

    def test_previous_worker_must_own_queues_even_before_rollout_protocol(self):
        (self.release / "scripts").mkdir()
        (self.release / "scripts/start-crm-worker.cjs").touch()
        info = self.root / "meminfo"
        info.write_text("MemTotal: 4000000 kB\nMemAvailable: 1000000 kB")
        ack = self.release / ".next/crm-state"
        with patch.object(slot.subprocess, "check_output", return_value="55"):
            for value in ("54 active", "55 paused"):
                ack.write_text(value)
                with self.assertRaises(SystemExit):
                    slot.admission(self.root, info=info)
            ack.write_text("55 active")
            slot.admission(self.root, info=info)

    def test_connections(self):
        for name in ("tcp", "tcp6"):
            (self.root / name).write_text("sl local_address rem_address st\n0: 0:0BB9 0:0 0A\n")
        self.assertTrue(slot.idle(3001, self.root))
        (self.root / "tcp6").write_text("sl local_address rem_address st\n1: 0:0BB9 0:0 01\n")
        self.assertFalse(slot.idle(3001, self.root))
        (self.root / "tcp").write_text("invalid")
        self.assertFalse(slot.idle(3002, self.root))

    def test_memory(self):
        self.assertFalse(slot.memory_ready("", 768))
        self.assertFalse(slot.memory_ready("MemTotal: 4000000 kB\nMemAvailable: 700000 kB", 768))
        self.assertFalse(slot.memory_ready("MemTotal: 16000000 kB\nMemAvailable: 800000 kB", 768))
        self.assertTrue(slot.memory_ready("MemTotal: 4000000 kB\nMemAvailable: 800000 kB", 768))

    def test_idle_early_retirement_and_legacy_grace(self):
        for legacy, expected in ((False,30),(True,900)):
            hold = self.release / ".next/legacy-crm"
            if legacy:
                hold.touch()
                hold.with_name("crm-state").write_text("55 paused")
                self.assertFalse(slot.quiet_legacy(hold))
                hold.with_name("legacy-idle").write_text("55")
                self.assertTrue(slot.quiet_legacy(hold))
                self.assertFalse(slot.quiet_legacy(hold, []))
                self.assertFalse(slot.quiet_legacy(hold, [
                    {"name":"estio-crm-green","pid":56,"pm2_env":{"status":"online"}}]))
            with patch.object(slot, "BASE", self.root), patch.object(slot,"STATE",self.state), \
                 patch.object(slot,"current",return_value=True), patch.object(slot,"idle",return_value=True), \
                 patch.object(slot.time,"monotonic",side_effect=[0,0,10,30,900]), patch.object(slot.time,"sleep") as wait, \
                 patch.object(slot.subprocess,"check_output",return_value=b'[{"name":"estio-app-blue"},{"name":"estio-crm-green","pid":55,"pm2_env":{"status":"online"}}]'), \
                 patch.object(slot.subprocess,"run") as run:
                slot.retire("blue","first",900)
                self.assertEqual(wait.call_count, 2 if expected == 30 else 3)
                self.assertEqual(run.call_args_list[0].args[0],["pm2","delete","estio-app-blue"])
                self.assertFalse(hold.exists())

    def test_successor_cancels_even_immediate_cleanup(self):
        with patch.object(slot,"STATE",self.state), patch.object(slot,"current",side_effect=[True,False]), \
             patch.object(slot,"idle",return_value=True), patch.object(slot.subprocess,"run") as run:
            slot.retire("blue","first",0)
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
