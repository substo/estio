"""Offline publication transitions and private database adapter for the browser test."""
import io
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import runpy
import sys
import threading
import unittest

here = Path(__file__).resolve().parent
observer = runpy.run_path(str(here / "library-observe.py"))
routes = runpy.run_path(str(here / "deploy-review-route.test.py"))


class Series(unittest.TestCase):
    def setUp(self):
        route = routes["Route"]()
        route.setUp()
        self.addCleanup(route.doCleanups)
        self.route = route
        self.spec = dict(edition="estio", location="east", actor="user_local", video_id="Fixture0001",
                         revision=1, release=route.serving, test="a"*40)
        self.steps = [dict(stage=name, method="POST", origin="https://estio.co", tenant="east",
                           url="https://estio.co/api/studio/library/import", status=200, build_id=route.serving["buildId"],
                           body=json.dumps(dict(input="https://youtu.be/Fixture0001", transcribe=True,
                                               idempotencyKey=f"00000000-0000-4000-8000-00000000000{key}")),
                           returned_id="00000000-0000-4000-8000-000000000004")
                      for name, key in (("original", 1), ("repeat", 2), ("retry", 2))]
        self.contacts = []
        self.reads = []

    def version(self, host, port):
        self.contacts.append((host, port))
        return "green"

    def check(self, edition, release):
        return observer["serving"](self.route.root, self.route.caddy, edition, release, self.version)

    def database(self, values, sql):
        self.reads.append(values.copy())
        if sql == observer["EMPTY"]:
            return "t"
        return json.dumps(dict(edition=self.spec["edition"], scopeDigest="a"*64, stage=values["stage"],
                               capturedAt=f"2026-12-23T12:00:0{len(self.reads)}.123Z"))

    def collect(self, hook=lambda stage: None, database=None):
        data = "".join(json.dumps(line)+"\n" for line in (self.spec, *self.steps))
        return observer["collect"](io.BytesIO(data.encode()), hook, self.check, database or self.database)

    def test_release_checked_around_all_four_reads(self):
        self.spec["edition"] = "substo"
        for step in self.steps:
            step.update(origin="https://substo.com", url="https://substo.com/api/studio/library/import")
        result = self.collect()
        self.assertEqual(self.contacts, [("substo.com", 3002)] * 8)
        self.assertEqual(len(self.reads), 4)
        self.assertEqual(result["release"], self.route.serving)
        self.assertNotRegex(json.dumps(result), "user_local|Fixture0001|request_key|returned_id|token|previous")

    def test_same_release_republished_while_waiting_for_the_retry(self):
        def replace(stage):
            if stage == "retry":
                file = self.route.state / "current-release.json"
                copy = self.route.state / "replacement"
                copy.write_bytes(file.read_bytes())
                copy.replace(file)
                (self.route.build / "estio-published").touch()
        with self.assertRaises(ValueError):
            self.collect(replace)
        self.assertEqual(len(self.reads), 3)

    def test_switch_away_and_back_during_the_final_database_read(self):
        def rollback(values, sql):
            row = self.database(values, sql)
            if values.get("stage") == "retry":
                self.route.caddy.write_text("reverse_proxy localhost:3001\n")
                self.route.caddy.write_text("reverse_proxy localhost:3002\n")
            return row
        with self.assertRaises(ValueError):
            self.collect(database=rollback)
        self.assertEqual(len(self.reads), 4)

    def test_wrong_web_process_or_drain_cannot_start(self):
        self.version = lambda *_: "other"
        with self.assertRaises(ValueError):
            self.collect()
        self.version = lambda *_: "green"
        (self.route.build / "estio-draining").touch()
        with self.assertRaises(RuntimeError):
            self.collect()
        self.assertFalse(self.reads)

    def test_local_version_uses_the_edition_and_rejects_redirects(self):
        requests = []
        class Version(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                requests.append((self.headers.get("Host"), self.path))
                self.send_response(200 if len(requests) == 1 else 302)
                self.end_headers()
                self.wfile.write(b'{"buildId":"serving"}')

        with HTTPServer(("127.0.0.1", 0), Version) as server:
            worker = threading.Thread(target=server.serve_forever, args=(0.03,))
            worker.start()
            try:
                self.assertEqual(observer["web_build"]("estio.co", server.server_port), "serving")
                with self.assertRaises(ValueError):
                    observer["web_build"]("substo.com", server.server_port)
            finally:
                server.shutdown()
                worker.join()
        self.assertEqual(requests, [("estio.co", "/api/version"), ("substo.com", "/api/version")])

    def test_no_prompt_for_nonempty_scope(self):
        with self.assertRaises(ValueError):
            self.collect(lambda *_: self.fail("unexpected prompt"), lambda *_: "f")

    def test_unrelated_retry_cannot_produce_a_series(self):
        self.steps[2]["body"] = self.steps[0]["body"]
        with self.assertRaises(ValueError):
            self.collect()
        self.assertEqual(len(self.reads), 3)

    def test_browser_mismatch_stops_before_reading_that_stage(self):
        for index, field, invalid in ((0, "build_id", None), (1, "build_id", "other"), (2, "build_id", "other"),
                                      (1, "url", "https://substo.com/api/studio/library/import"),
                                      (0, "origin", "https://substo.com"), (1, "tenant", "west"),
                                      (0, "method", "GET"), (2, "status", 302),
                                      (0, "body", self.steps[0]["body"].replace("Fixture0001", "Fixture0002")),
                                      (1, "body", self.steps[1]["body"].replace("youtu.be/", "www.youtube.com/watch?v=")),
                                      (2, "body", self.steps[1]["body"] + " ")):
            with self.subTest(stage=index, field=field):
                self.reads.clear()
                saved = self.steps[index][field]
                self.steps[index][field] = invalid
                with self.assertRaises(ValueError):
                    self.collect()
                self.assertEqual(len(self.reads), index + 1)
                self.steps[index][field] = saved

    def test_key_only_series_cannot_verify_the_browser(self):
        self.steps[0] = dict(stage="original", request_key=json.loads(self.steps[0]["body"])["idempotencyKey"],
                             returned_id=self.steps[0]["returned_id"])
        with self.assertRaises(ValueError):
            self.collect()
        self.assertEqual(len(self.reads), 1)

    def test_reject_psql_input_before_launch(self):
        with self.assertRaises(ValueError):
            observer["query"](([], {}), {"location": "one\ntwo"}, observer["EMPTY"])


def fixture(directory, psql):
    # The disposable server listens only on this private Unix socket.
    assert directory.startswith("/tmp/dearbuild-test-") and Path(directory).name == directory[5:]
    route = routes["Route"]()
    route.setUp()
    try:
        print(json.dumps(route.serving), flush=True)
        connection = ([psql, "-h", directory, "-p", "55439", "-U", "fixture", "-d", "postgres"], {})
        proof = observer["collect"](sys.stdin.buffer, lambda s: print(s, flush=True),
            lambda e, r: observer["serving"](route.root, route.caddy, e, r, lambda *_: "green"),
            lambda values, sql: observer["query"](connection, values, sql))
        print(json.dumps(proof), flush=True)
    finally:
        route.doCleanups()


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--fixture":
        fixture(*sys.argv[2:])
    else:
        unittest.main()
