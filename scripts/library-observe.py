"""Read three isolated Studio import observations on one publication. Never submit or sign."""
from contextlib import closing
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import pwd
import re
import resource
import runpy
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
ROUTE = runpy.run_path(str(HERE / "deploy-review-admission.py"))
UUID = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
HOST = {"estio": "estio.co", "substo": "substo.com"}
EMPTY = """
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SELECT count(*) = 1 AND NOT EXISTS (
  SELECT FROM studio.studio_records WHERE location_id = :'location' AND kind = 'reference'
) FROM public."Location" l
JOIN public."UserLocationRole" m ON m."locationId" = l.id
JOIN public."User" u ON u.id = m."userId" AND u."authRealm" = l."authRealm"
WHERE l.id = :'location' AND l."authRealm"::text = :'edition' AND u."clerkId" = :'actor';
COMMIT;
"""


def require(ok):
    if not ok:
        raise ValueError("Invalid Library observation")


def parse(raw):
    return json.loads(raw, object_pairs_hook=ROUTE["_unique"])


def web_build(host, port):
    with closing(HTTPConnection("127.0.0.1", port, timeout=4)) as client:
        client.request("GET", "/api/version", headers={"Host": host, "Connection": "close"})
        reply = client.getresponse()
        data = reply.read(1025)
        require(reply.status == 200 and len(data) <= 1024)
        return parse(data)["buildId"]


def serving(root, caddy, edition, release, version=web_build):
    # Compare file identities too. A switch back to the same build is a new observation.
    destination = ROUTE["_destination"](root, release["revision"])
    require(destination[0] == release)
    text, identity = ROUTE["_read"](caddy, 131072)
    port = {"blue": 3001, "green": 3002}[release["slot"]]
    require(set(re.findall(r"reverse_proxy\s+localhost:(3001|3002)\b", text)) == {str(port)})
    link = (root / "estio-app").lstat()
    require(version(HOST[edition], port) == release["buildId"])
    require(ROUTE["_destination"](root, release["revision"]) == destination and
            ROUTE["_read"](caddy, 131072)[1] == identity and
            (root / "estio-app").lstat().st_ctime_ns == link.st_ctime_ns)
    return destination, identity, link.st_ino, link.st_ctime_ns


def query(connection, variables, statement):
    # No user or request data in process arguments. Never inherit arbitrary PG options.
    settings = ""
    for name, value in variables.items():
        require(re.fullmatch("[a-z_]+", name) and re.fullmatch("[A-Za-z0-9_-]{1,160}", value))
        settings += f"\\set {name} '{value}'\n"
    command, env = connection
    reply = subprocess.run([*command, "-XwqAt", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                           env={**env, "PGOPTIONS": "-c default_transaction_read_only=on -c statement_timeout=5000"},
                           text=True, input=settings + statement, timeout=12, capture_output=True, check=True)
    require(len(reply.stdout) <= 4096 and len(reply.stdout.splitlines()) == 1)
    return reply.stdout.strip()


def collect(source, prompt, check, database):
    def read():
        data = source.readline(4097)
        require(len(data) <= 4096 and data.endswith(b"\n"))
        return parse(data.decode("utf8"))

    spec = read()
    require(set(spec) == {"edition", "location", "actor", "video_id", "release", "revision", "test"})
    edition, release = spec["edition"], spec["release"]
    require(edition in HOST and re.fullmatch("[a-f0-9]{40}", spec["test"]) and
            type(spec["revision"]) is int and 0 < spec["revision"] <= 2147483647)
    scope = {k: spec[k] for k in ("edition", "location", "actor", "video_id")}
    require(re.fullmatch("[a-zA-Z0-9_-]{11}", scope["video_id"]))
    snapshot = (HERE / "build/library-snapshot.sql").read_text()
    opening = check(edition, release)
    start = time.monotonic()

    def unchanged():
        require(check(edition, release) == opening and 0 <= time.monotonic() - start <= 900)

    require(database(scope, EMPTY) == "t")
    unchanged()
    snapshots = []
    first = first_url = repeat_body = None
    origin = "https://" + HOST[edition]
    for stage in ("original", "repeat", "retry"):
        prompt(stage)
        result = read()
        # A healthy local process cannot tell us which build answered the browser.
        require(set(result) == {"stage", "method", "origin", "url", "tenant", "body", "status", "build_id", "returned_id"})
        require(result["stage"] == stage and result["method"] == "POST" and result["status"] == 200 and
                result["origin"] == origin and result["url"] == origin + "/api/studio/library/import" and
                result["tenant"] == scope["location"] and result["build_id"] == release["buildId"])
        body = result["body"]
        command = parse(body)
        require(set(command) == {"input", "transcribe", "idempotencyKey"} and command["transcribe"] is True and
                command["input"] in ("https://youtu.be/" + scope["video_id"],
                                     "https://www.youtube.com/watch?v=" + scope["video_id"]))
        key = command["idempotencyKey"]
        require(re.fullmatch(UUID, key) and re.fullmatch(UUID, result["returned_id"]))
        if stage == "original":
            first = key
            first_url = command["input"]
            scope["original_id"] = result["returned_id"]
        elif stage == "repeat":
            require(key != first and command["input"] == first_url)
            repeat_body = body
        else:
            require(body == repeat_body)
        unchanged()
        row = parse(database({**scope, "stage": stage, "request_key": key, "returned_id": result["returned_id"]}, snapshot))
        unchanged()
        require(row["stage"] == stage and row["edition"] == edition)
        if snapshots:
            require(row["scopeDigest"] == snapshots[0]["scopeDigest"] and
                    row["capturedAt"] > snapshots[-1]["capturedAt"])
        snapshots.append(row)
    return dict(project="estio-pilot", feature="pilot-20261220-studio-source-import", edition=edition,
                revision=spec["revision"], scenario="library-video-import", release=release,
                test=spec["test"], snapshots=snapshots)


def main():
    require(sys.platform == "linux" and os.getuid() == os.geteuid() != 0 and
            sys.flags.isolated and sys.flags.no_site and len(sys.argv) == 1)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)
    home = pwd.getpwuid(os.getuid()).pw_dir
    connection = (["/usr/bin/psql", "-d", "service=estio_library_observer dbname=estio user=estio_library_observer "
                   "host=127.0.0.1 hostaddr=127.0.0.1 port=5432 connect_timeout=4"], {"HOME": home, "LC_ALL": "C"})
    result = collect(sys.stdin.buffer, lambda s: print(s, file=sys.stderr, flush=True),
                     lambda e, r: serving(Path("/home/martin"), Path("/etc/caddy/Caddyfile"), e, r),
                     lambda values, sql: query(connection, values, sql))
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Library observation unavailable. Discard this series.")
