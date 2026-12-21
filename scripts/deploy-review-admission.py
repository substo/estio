"""Close DearBuild writers under the canonical lease. Never open a gate here."""
import os
from pathlib import Path
import subprocess
import sys

# The migration installs no grants. A filtered restore can retain the ledger
# and lose this schema. A missing schema is never evidence of a closed gate.
INVENTORY = """
WITH functions AS (
 SELECT p.proname, p.proowner, p.proacl, p.oid
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='review_admission'
 OR (n.nspname='guidance_evidence' AND p.proname='sample_share')
)
SELECT CASE
 WHEN NOT EXISTS (
   SELECT FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
   WHERE n.nspname='review_admission' AND t.relname='gate' AND t.relkind='r'
     AND t.relrowsecurity AND t.relowner=n.nspowner
 ) OR (SELECT count(*) FROM functions WHERE proname IN ('sample','close_gate','open_gate')) <> 3
 THEN 'missing'
 WHEN EXISTS (
   SELECT FROM functions f, aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
   WHERE a.grantee<>f.proowner
 ) OR EXISTS (
   SELECT FROM pg_namespace n, aclexplode(n.nspacl) a
   WHERE n.nspname='review_admission' AND a.grantee<>n.nspowner
 ) THEN 'configured'
 ELSE 'unprovisioned' END
"""
# Do not return or log the challenge. A future opening needs a new close
# under its own lease after acceptance, even when this rollout succeeds.
CLOSE = "SELECT review_admission.close_gate() IS NOT NULL"
CHECK = "SELECT review_admission.sample(true) IS NULL"
OWNER, OPERATOR, READER = "estio_owner", "estio_review_operator", "estio_review_app"


def enforce(action, query):
    if action not in ("close", "check"):
        raise ValueError()
    state = query(OWNER, INVENTORY)
    if state == "unprovisioned":
        return "DearBuild admission has no runtime grants."
    if state != "configured":
        raise RuntimeError()
    if action == "close" and query(OPERATOR, CLOSE) != "t":
        raise RuntimeError()
    # Separate login and transaction. A denied read or absent result is fatal.
    if query(READER, CHECK) != "t":
        raise RuntimeError()
    return "DearBuild admission is closed."


def production_query(login, statement):
    services = Path("/root/.config/estio/postgres/services")
    if (login not in (OWNER, OPERATOR, READER) or services.is_symlink() or
            not services.is_file() or services.stat().st_uid or services.stat().st_mode & 0o077):
        raise RuntimeError()
    connection = (f"service=estio_{login} dbname=estio user={login} host=127.0.0.1 "
                  "hostaddr=127.0.0.1 port=5432 connect_timeout=5")
    sql = f"""
    BEGIN ISOLATION LEVEL READ COMMITTED;
    SET LOCAL search_path=pg_catalog,pg_temp;
    SET LOCAL statement_timeout='15s';
    SET LOCAL lock_timeout='10s';
    DO $identity$
    BEGIN
      IF (current_database()='estio' AND session_user='{login}' AND current_user=session_user
          AND inet_server_addr()='127.0.0.1' AND inet_server_port()=5432
          AND NOT pg_is_in_recovery()) IS NOT TRUE THEN RAISE EXCEPTION 'Wrong target'; END IF;
    END $identity$;
    {statement};
    COMMIT;
    """
    result = subprocess.run(["/usr/bin/psql", "-XwqAt", "-v", "ON_ERROR_STOP=1", "-d", connection],
                            input=sql, text=True, capture_output=True, check=True, timeout=25,
                            env={"PGSERVICEFILE": str(services), "LC_ALL": "C", "HOME": "/root"})
    lines = result.stdout.splitlines()
    if len(lines) != 1:
        raise RuntimeError()
    return lines[0]


def main():
    if os.getuid() != 0 or len(sys.argv) != 4:
        raise RuntimeError()
    action, token, live = sys.argv[1:]
    def lease():
        subprocess.run(["python3", "/usr/local/lib/estio/deploy-guard.py", "check", token, live],
                       check=True, capture_output=True, timeout=10)
    lease()
    message = enforce(action, production_query)
    lease()
    print(message)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("DearBuild admission unavailable. Stop rollout and verify closure under the deployment lease.")
