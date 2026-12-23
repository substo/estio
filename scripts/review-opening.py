"""One private Review session after release acceptance. Never imported by deployment.

The trusted host supplies the independent lease,
a single-use approval consumer and an already verified database destination.
There is no CLI, web entry, grant, default approval or automatic retry.
"""
import contextlib
import json
import os
import select
import subprocess
import time


def require(ok):
    if not ok:
        raise RuntimeError("Private session unavailable")


def request(publication, digest):
    """Exact scope for independent approval. Excludes the lease and database state."""
    return json.dumps({"action": "one-private-library-session", "publication": publication,
                       "bundle": digest}, sort_keys=True, separators=(",", ":"))


# Keep the UUID inside one PostgreSQL backend across two committed transactions.
# Never put it in a query string, stdout, arguments, or the child environment.
BEGIN = """
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='8s';
"""
# Verify the reader and operator address the same running database. A Unix
# socket has no inet_server_addr. The host still pins the connection endpoint.
TARGET = """SELECT jsonb_build_array(current_database(), oid, current_setting('port'),
    inet_server_addr(), extract(epoch FROM pg_postmaster_start_time()))::text
    FROM pg_database WHERE datname=current_database()"""


def issue(target):
    require(target and len(target) < 512)
    encoded = target.encode("ascii").hex()
    return BEGIN + f"""
SET idle_session_timeout='45s';
DO $issue$
BEGIN
  IF session_user <> 'estio_review_operator' OR session_user <> current_user
     OR pg_is_in_recovery()
     OR ({TARGET}) IS DISTINCT FROM convert_from(decode('{encoded}', 'hex'), 'UTF8')
     THEN RAISE EXCEPTION 'Invalid operator'; END IF;
  PERFORM set_config('estio.review_ticket', review_admission.close_gate()::text, false);
END $issue$;
COMMIT;
SELECT 'closed';
"""


def opening(evidence):
    encoded = json.dumps(evidence, separators=(",", ":"), sort_keys=True).encode("ascii").hex()
    return BEGIN + f"""
DO $open$
BEGIN
  PERFORM review_admission.open_gate(current_setting('estio.review_ticket')::uuid,
    convert_from(decode('{encoded}', 'hex'), 'UTF8'));
  PERFORM set_config('estio.review_ticket', '', false);
END $open$;
COMMIT;
SELECT 'opened';
"""


def exchange(process, sql, expected):
    process.stdin.write(sql.encode("ascii"))
    process.stdin.flush()
    end = time.monotonic() + 15
    output = b""
    while output != expected:
        require(select.select([process.stdout], [], [], max(0, end - time.monotonic()))[0])
        chunk = os.read(process.stdout.fileno(), 64)
        require(chunk)
        output += chunk
        require(expected.startswith(output))


@contextlib.contextmanager
def transactions(psql, connection, env):
    """Use a direct operator connection. The host verifies the exact server and database."""
    with subprocess.Popen([psql, "-XwqAt", "-v", "ON_ERROR_STOP=1", "-d", connection],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          cwd="/", env=env, start_new_session=True) as process:
        try:
            yield lambda sql, marker: exchange(process, sql, marker)
            process.stdin.close()
            require(process.wait(timeout=5) == 0 and not process.stdout.read(1))
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def run(session, operator, root, revision, slot, guard, token, *args, **kwargs):
    """Exclude deployment and other supervised operations until the session drains."""
    owner = guard.lease(token)

    def lease():
        manifest = guard.check(token, revision)
        current = guard.lease(token)
        require(manifest["token"] != token and current["expectedRevision"] == revision)
        require((owner["pid"], owner["start"]) == (current["pid"], current["start"]))

    require(guard.state == root / ".deploy-state" and guard.live == root / "estio-app" and guard.caddy)
    lease()
    with guard.drain_lock():
        _run(session, operator, root, revision, slot, lease, *args, **kwargs)


def _run(session, operator, root, revision, slot, lease, query, listener, files,
         node, bundle, digest, uid, gid, *, approval, connect, on_start):
    lease()
    original = operator["_destination"](root, revision)
    published = original[0]
    require(published["slot"] == session["SLOTS"][slot])

    def unchanged():
        lease()
        require(operator["_destination"](root, revision) == original)
        lease()

    def verify_closed():
        session["check_closed"](operator, root, revision, slot, unchanged, query,
                                listener, files, node, bundle, digest, uid, gid)

    # Refuse an existing opening or a mismatched process before any writes.
    verify_closed()
    require(approval.consume(request(published, digest)) is True)
    unchanged()
    with connect() as send:
        require(query(operator["READER"], operator["CHECK"]) == "t")
        target = query(operator["READER"], TARGET)
        unchanged()
        approval.before_write()
        send(issue(target), b"closed\n")
        # A new transaction and the web process must both observe closure.
        # check_closed authenticates every publication field via the receipt.
        verify_closed()
        evidence = {"published": published, "uncached": published, "activePort": int(slot),
                    "marker": revision}
        unchanged()
        approval.before_write()
        send(opening(evidence), b"opened\n")

    # An ambiguous commit or an unreadable opening requires reconciliation by
    # the operator. Never try opening again or close an unidentified generation.
    def snapshot():
        return operator["route_snapshot"](root, revision, unchanged, query)

    admitted = snapshot()
    observed = json.loads(admitted)
    require(observed["routed"] == published)

    def pinned(login, statement):
        require((login, statement) == (operator["READER"], "SELECT review_admission.sample(false)"))
        raw = query(login, statement)
        sample = json.loads(raw, object_pairs_hook=operator["_unique"])
        require(sample["generation"] == observed["generation"])
        return raw

    try:
        session["supervise"](operator, root, revision, slot, unchanged, pinned, listener,
                             files, node, bundle, digest, uid, gid, on_start)
    finally:
        # The listener has stopped accepting requests and drained submitted Saves.
        # Never change another operator's gate after ownership or identity loss.
        require(snapshot() == admitted)
        unchanged()
        require(query(operator["OPERATOR"], operator["CLOSE"]) == "t")
        unchanged()
        require(query(operator["READER"], operator["CHECK"]) == "t")
        unchanged()
