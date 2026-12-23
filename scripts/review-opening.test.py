"""Fault injection around real local release files and an independent Guard lease."""
import contextlib
import json
from pathlib import Path
import runpy
import unittest

here = Path(__file__).resolve().parent
opening = runpy.run_path(str(here / "review-opening.py"))
operator = runpy.run_path(str(here / "deploy-review-admission.py"))
route = runpy.run_path(str(here / "deploy-review-route.test.py"))


class Opening(unittest.TestCase):
    def setUp(self):
        fixture = self.site = route["Route"]()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.guard = fixture.guard
        self.digest = "1" * 64
        self.token = "private-session"
        self.expected = opening["request"](fixture.serving, self.digest)
        self.approvals = {self.expected}
        self.events = []
        self.failure = None
        self.gate = None
        holder = fixture.hold(self.token, fixture.serving["revision"])
        holder.__enter__()
        self.addCleanup(holder.__exit__, None, None, None)

    def consume(self, scope):
        self.events.append("approve")
        if scope not in self.approvals:
            return False
        self.approvals.remove(scope)
        if self.failure == "changed":
            self.site.caddy.write_text("reverse_proxy localhost:3001")
        return True

    def before_write(self):
        self.assertNotIn(self.expected, self.approvals)
        if self.failure == "approval expired" and "closed" in self.events:
            raise RuntimeError

    def query(self, login, sql):
        if login == operator["OPERATOR"]:
            self.assertEqual(sql, operator["CLOSE"])
            self.events.append("withdraw")
            self.gate = None
            if self.failure == "lost withdrawal":
                raise TimeoutError
            return "t"
        self.assertEqual(login, operator["READER"])
        if sql == operator["CHECK"]:
            if self.failure == "unconfirmed" and "withdraw" in self.events:
                return ""
            return "t" if self.gate is None else "f"
        if sql == opening["TARGET"]:
            return "destination"
        self.assertEqual(sql, "SELECT review_admission.sample(false)")
        return json.dumps(self.gate)

    def check_closed(self, *args):
        args[4]()
        self.events.append("probe")
        if self.gate or (self.failure == "probe" and "closed" in self.events):
            raise RuntimeError

    @contextlib.contextmanager
    def connect(self):
        def send(sql, marker):
            name = marker.decode().strip()
            self.events.append(name)
            if name == "opened":
                self.assertIn("review_admission.open_gate", sql)
                self.assertIn("current_setting('estio.review_ticket')", sql)
                self.gate = self.site.gate.copy()
            else:
                self.assertIn("review_admission.close_gate", sql)
                self.assertIsNone(self.gate)
            if self.failure == name:
                raise TimeoutError
        yield send

    def supervise(self, *args):
        self.events.append("serve")
        with self.assertRaises(RuntimeError):
            with self.guard.drain_lock():
                self.fail("overlapping operation")
        if self.failure == "replaced":
            self.gate["generation"] = "0"*32
        if self.failure == "expired":
            self.guard.ttl = -1
        args[4]()
        args[5](operator["READER"], "SELECT review_admission.sample(false)")
        if self.failure == "listener":
            raise RuntimeError

    def session(self):
        opening["run"]({"SLOTS": {"3002":"green"}, "check_closed": self.check_closed,
                        "supervise": self.supervise}, operator, self.site.root,
                       self.site.serving["revision"],
                       "3002", self.guard, self.token, self.query, None, [], None, None, self.digest,
                       501, 20, approval=self, connect=self.connect, on_start=None)

    def test_exact_approval_once_and_lock_through_end(self):
        self.session()
        self.assertEqual(self.events, ["probe", "approve", "closed", "probe", "opened", "serve", "withdraw"])
        self.assertIsNone(self.gate)
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertEqual(self.events.count("opened"), 1)

    def test_other_bundle_cannot_use_approval(self):
        self.digest = "2"*64
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertEqual(self.events, ["probe","approve"])

    def test_other_operation_blocks_before_approval(self):
        with self.guard.drain_lock(shared=True), self.assertRaises(RuntimeError):
            self.session()
        self.assertEqual(self.events, [])

    def test_changed_route_at_approval(self):
        self.failure = "changed"
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertNotIn("closed", self.events)

    def test_approval_expires_during_second_probe(self):
        self.failure = "approval expired"
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertEqual(self.events[-2:], ["closed","probe"])

    def test_second_check_fails_after_close(self):
        self.failure = "probe"
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertEqual(self.events[-2:], ["closed","probe"])

    def test_lost_close_does_not_open(self):
        self.failure = "closed"
        with self.assertRaises(TimeoutError):
            self.session()
        self.assertNotIn("opened", self.events)

    def test_unknown_open_never_serves_or_retries(self):
        self.failure = "opened"
        with self.assertRaises(TimeoutError):
            self.session()
        self.assertEqual(self.events.count("opened"), 1)
        self.assertNotIn("serve", self.events)
        self.assertNotIn("withdraw", self.events)

    def test_listener_failure_closes_verified_generation(self):
        self.failure = "listener"
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertIsNone(self.gate)
        self.assertEqual(self.events[-1], "withdraw")

    def test_replacement_is_never_served_or_closed(self):
        self.failure = "replaced"
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertNotIn("withdraw", self.events)

    def test_expired_lease_forbids_further_mutation(self):
        self.failure = "expired"
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertNotIn("withdraw", self.events)

    def test_unknown_close_is_not_success(self):
        self.failure = "lost withdrawal"
        with self.assertRaises(TimeoutError):
            self.session()
        self.assertEqual(self.events.count("withdraw"), 1)

    def test_reader_must_confirm_closure(self):
        self.failure = "unconfirmed"
        with self.assertRaises(RuntimeError):
            self.session()
        self.assertEqual(self.events.count("withdraw"), 1)


if __name__ == "__main__":
    unittest.main()
