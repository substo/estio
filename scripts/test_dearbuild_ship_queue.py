import argparse
import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import dearbuild_ship_queue as queue


class QueueTest(unittest.TestCase):
    def setUp(self):
        old = os.umask(0o077)
        self.addCleanup(os.umask, old)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()

    def call(self, operation, **args):
        db = queue.connect(self.root)
        try:
            return queue.mutate(db, operation, **args)
        finally:
            db.close()

    def add(self, number, requester="session", retry=None):
        return self.call("enqueue", branch="work/test"+str(number), sha="%040x"%number, area="Studio",
                         requester=requester, retry=retry, summary="Private", approval="owner", cleanup="held",
                         path="/private", smoke=["/studio"])

    def test_concurrent_producers_and_claims(self):
        with ThreadPoolExecutor(8) as pool:
            jobs = list(pool.map(lambda n: self.add(n%4, "thread"+str(n)), range(16)))
            wakes = [r["wake"] for r in jobs if "wake" in r]
            self.assertEqual(len(wakes), 1)
            self.assertEqual(len({j["id"] for j in jobs}), 4)
            def claim(_):
                try:
                    return self.call("claim", wake=wakes[0])
                except ValueError:
                    return None
            winners = [v for v in pool.map(claim,range(8)) if v]
            self.assertEqual(len(winners), 1)
            self.assertEqual(len(winners[0]["recipients"]), 4)
            self.assertEqual(winners[0]["id"], 1)

    def test_lost_wake_publication_and_recovery(self):
        old = self.add(1)
        self.assertTrue(self.add(2)["unconfirmed"])
        wake = self.call("wake")["wake"]
        with self.assertRaises(ValueError):
            self.call("claim", wake=old["wake"])
        self.call("notified", wake=wake)
        first = self.call("claim", wake=wake)
        key = dict(id=first["id"], claim=first["claim"])
        release = dict(revision="a"*40, build="blue")
        with self.assertRaises(ValueError):
            self.call("finish", **key, **release, outcome="accepted")
        self.call("start", **key, revision=release["revision"])
        with self.assertRaises(ValueError):
            self.call("finish", **key, outcome="blocked")
        with self.assertRaises(ValueError):
            self.call("finish", **key, outcome="accepted", revision=release["revision"])
        self.call("verifying", **key, **release)
        self.assertEqual(self.add(1,"another")["state"], "verifying")
        with self.assertRaises(ValueError):
            self.call("wake")
        with self.assertRaises(ValueError):
            self.call("finish", **key, revision="b"*40, build="blue", outcome="accepted")
        self.call("hold", **key)
        with self.assertRaises(ValueError):
            self.call("finish", **key, outcome="failed")
        done = self.call("finish", **key, **release, outcome="accepted")
        self.assertEqual(len(done["recipients"]),2)
        second = self.call("claim",wake=done["next"])
        self.assertEqual(second["id"], 2)
        with self.assertRaises(ValueError):
            self.call("finish", **key, **release, outcome="accepted")
        self.assertEqual(self.add(1)["state"],"accepted")
        self.call("replied",id=1,requester="another")
        db = queue.connect(self.root)
        self.assertEqual(len(queue.recipients(db,1)),1)
        snapshot = db.execute("SELECT snapshot FROM inbox").fetchone()[0]
        self.assertEqual([r["state"] for r in json.loads(snapshot)["rows"]], ["claimed","accepted"])
        for sensitive in ("Private","private","owner","session",second["claim"],wake):
            self.assertNotIn(sensitive,snapshot)
        db.close()

    def test_blocked_and_rollback(self):
        one = self.call("claim",wake=self.add(1)["wake"])
        self.add(2)
        next_wake = self.call("finish",id=1,claim=one["claim"],outcome="blocked")["next"]
        two = self.call("claim",wake=next_wake)
        self.call("hold",id=2,claim=two["claim"])
        self.call("finish",id=2,claim=two["claim"],outcome="failed",reconciled=True)
        self.assertEqual(self.add(2)["state"], "failed")
        with self.assertRaises(ValueError):
            self.add(2,retry=1)
        self.assertIn("wake",self.add(2,retry=2))
        self.assertEqual(self.add(2,retry=2)["id"],3)

    def test_enqueue_checks_task_owner_and_pushed_head(self):
        admin = self.root / "worktrees" / "test"
        admin.mkdir(parents=True)
        receipt = self.root / "estio-worktree-closeout"
        receipt.mkdir()
        path = Path.cwd()
        def identity(p):
            return [p.stat().st_dev, p.stat().st_ino]
        registration = dict(t3=True,session="owner",branch="refs/heads/work/test",path=str(path),
                            git_id=identity(admin),checkout_id=identity(path))
        (receipt / (hashlib.sha256(os.fsencode(path)).hexdigest()+".json")).write_text(json.dumps(registration))
        task = argparse.Namespace(command="enqueue",requester="wrong",sha="a"*40,cleanup="enrolled")
        replies = ["git@github.com:substo/estio.git","work/test",str(path),"",task.sha,str(self.root),str(admin)]
        with patch.object(queue,"remote_tip",return_value=task.sha):
            with patch.object(queue,"git",side_effect=replies), self.assertRaisesRegex(ValueError,"registration"):
                queue.check_checkout(task)
            task.requester = "owner"
            with patch.object(queue,"git",side_effect=replies):
                queue.check_checkout(task)
            self.assertEqual(task.branch,"work/test")
        with patch.object(queue,"remote_tip",return_value="b"*40), patch.object(queue,"git",side_effect=replies):
            with self.assertRaisesRegex(ValueError,"Pushed revision differs"):
                queue.check_checkout(task)

    def test_finish_races_new_request_without_losing_wake(self):
        one = self.call("claim", wake=self.add(1)["wake"])
        with ThreadPoolExecutor(2) as pool:
            result = pool.submit(self.call,"finish",id=1,claim=one["claim"],outcome="blocked")
            new = pool.submit(self.add,2)
            tokens = [result.result().get("next"),new.result().get("wake")]
        self.assertEqual(sum(bool(t) for t in tokens),1)
        self.assertEqual(self.call("claim",wake=tokens[0] or tokens[1])["id"],2)

    def test_panel_checks_the_linked_checkout_before_git_and_binds_the_release_base(self):
        path = self.root / ".t3/worktrees/Estio/task"
        common = self.root / "Projects/Estio/.git"
        admin = common / "worktrees/task"
        path.mkdir(parents=True)
        admin.mkdir(parents=True)
        db = queue.connect(self.root)
        self.addCleanup(db.close)
        with patch.object(Path,"home",return_value=self.root), patch.object(Path,"cwd",return_value=path):
            with patch.object(queue,"git") as git, self.assertRaises(ValueError):
                queue.panel_review(db,"thread","work/test")
            git.assert_not_called()
            (path/".git").write_text("gitdir: "+str(admin))
            (admin/"gitdir").write_text(str(path/".git"))
            receipt = common / "estio-worktree-closeout"
            receipt.mkdir()
            def identity(p):
                return [p.stat().st_dev, p.stat().st_ino]
            (receipt/(hashlib.sha256(os.fsencode(path)).hexdigest()+".json")).write_text(json.dumps(
                dict(t3=True,session="thread",branch="refs/heads/work/test",path=str(path),
                     git_id=identity(admin),checkout_id=identity(path))))
            head = "a"*40
            def review(base):
                replies = [head,"git@github.com:substo/estio.git","work/test",str(path),"",head,
                           str(common),str(admin),str(common),base,"1","","file.ts\0"]
                with patch.object(queue,"git",side_effect=replies), patch.object(queue,"remote_tip",side_effect=[head,base]):
                    return queue.panel_review(db,"thread","work/test")
            first = review("b"*40)
            self.assertEqual(first["files"],1)
            self.assertNotEqual(first["binding"],review("c"*40)["binding"])

    def test_panel_review_refuses_changed_and_unapproved_retries(self):
        db = queue.connect(self.root)
        self.addCleanup(db.close)
        args = argparse.Namespace(requester="thread",branch="work/test",approval=None,binding=None)
        review = dict(head="a"*40,base="b"*40,binding="c"*64,commits=1,files=2,branch=args.branch)
        with patch.object(queue,"panel_review",side_effect=lambda *_: dict(review)):
            self.assertEqual(queue.panel_submit(db,args),dict(report=review))
            self.assertIsNone(queue.first(db))
            args.approval = "12345678-1234-1234-1234-123456789012"
            args.binding = "d"*64
            with self.assertRaises(ValueError):
                queue.panel_submit(db,args)
            args.binding = review["binding"]
            result = queue.panel_submit(db,args)
            self.assertIn("wake",result)
            self.assertEqual(result["report"]["job"],dict(id=1,state="queued"))
            self.assertTrue(queue.recipients(db,1)[0]["panel"])
            review["job"] = dict(id=1,state="verifying")
            with self.assertRaises(ValueError):
                queue.panel_submit(db,args)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM jobs").fetchone()[0],1)
            key = self.call("claim",wake=result["wake"])
            self.call("finish",id=1,claim=key["claim"],outcome="blocked")
            review["job"] = dict(id=1,state="blocked")
            with self.assertRaisesRegex(ValueError,"already used"):
                queue.panel_submit(db,args)
            args.approval = "12345678-1234-1234-1234-123456789013"
            retry = queue.panel_submit(db,args)
            self.assertEqual(retry["report"]["job"]["id"],2)
            key = self.call("claim",wake=retry["wake"])
            self.call("start",id=2,claim=key["claim"],revision="e"*40)
            self.call("hold",id=2,claim=key["claim"])
            self.call("finish",id=2,claim=key["claim"],outcome="failed",reconciled=True)
            review.update(job=dict(id=2,state="failed"),commits=0,files=0)
            args.approval = "12345678-1234-1234-1234-123456789014"
            self.assertEqual(queue.panel_submit(db,args)["report"]["job"]["id"],3)

    def test_moved_branch(self):
        ref = "refs/heads/work/test"
        with patch.object(queue,"git",side_effect=["", "b"*40+"\t"+ref]):
            with self.assertRaisesRegex(ValueError,"Task moved"):
                queue.verify_candidate(dict(branch="work/test",sha="a"*40,state="claimed"),"c"*40)
        with patch.object(queue,"git",side_effect=["", "b"*40+"\t"+ref+"2"]):
            with self.assertRaises(ValueError):
                queue.remote_tip("work/test")


if __name__ == "__main__":
    unittest.main()
