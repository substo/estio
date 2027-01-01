"""One private Estio release inbox. This program never runs a deployment or sends messages."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import time

ROOT = Path.home() / ".config/estio/ship-queue"
CANONICAL = Path.home() / "Projects/Estio-release"
RELEASE = "release/studio-go-live"
AREAS = ("DearBuild", "Studio", "Estio", "Substo", "Infrastructure")
ACTIVE = ("claimed", "deploying", "verifying", "held")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def git(*args):
    return subprocess.check_output(["git", "--no-replace-objects", "-c", "core.fsmonitor=false",
                                    "-c", "core.hooksPath=/dev/null", *args], text=True, timeout=40,
                                   env=dict(os.environ, GIT_TERMINAL_PROMPT="0")).strip()


def remote_tip(branch):
    git("check-ref-format", "--branch", branch)
    ref = "refs/heads/" + branch
    lines = git("ls-remote", "--exit-code", "--refs", "origin", ref).splitlines()
    require(len(lines) == 1 and lines[0].endswith("\t" + ref), "Remote branch not found")
    return lines[0].split()[0]


def check_checkout(args):
    require(git("remote", "get-url", "origin") == "git@github.com:substo/estio.git", "Wrong origin")
    branch = git("symbolic-ref", "--short", "HEAD")
    if args.command != "enqueue":
        require(Path.cwd() == CANONICAL and branch == RELEASE, "Keeper operation needs canonical checkout")
        return
    path = Path.cwd()
    require(branch != RELEASE and git("rev-parse", "--show-toplevel") == str(path), "Use task root")
    require(not git("status", "--porcelain") and git("rev-parse", "HEAD") == args.sha, "Dirty or changed task")
    require(remote_tip(branch) == args.sha, "Pushed revision differs")
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    receipt = common / "estio-worktree-closeout" / (hashlib.sha256(os.fsencode(path)).hexdigest() + ".json")
    if receipt.exists():
        record = json.loads(receipt.read_text())
        require(record["path"] == str(path) and record["branch"] == "refs/heads/" + branch and
                (not record["t3"] or record["session"] == args.requester), "Check owner registration")
        for key, location in (("checkout_id", path), ("git_id", Path(git("rev-parse", "--absolute-git-dir")))):
            info = location.stat()
            require(record[key] == [info.st_dev, info.st_ino], "Checkout replaced")
    else:
        require(args.cleanup == "excluded", "Missing registration. Check owner or explicitly exclude cleanup")
    args.branch, args.path = branch, str(path)


def connect(root):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    file = root / "queue.sqlite3"
    for item in (root, file):
        require(not item.is_symlink(), "Unexpected symlink")
        if item.exists():
            info = item.stat()
            require(info.st_uid == os.getuid() and not info.st_mode & 0o077, "Private directory and file required")
    db = sqlite3.connect(file, timeout=10)
    db.row_factory = sqlite3.Row
    db.executescript("""
      CREATE TABLE IF NOT EXISTS jobs(
        id INTEGER PRIMARY KEY, branch TEXT, sha TEXT, area TEXT, state TEXT DEFAULT 'queued',
        claim TEXT, revision TEXT, build TEXT, created INTEGER, retry INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS one_request ON jobs(branch,sha) WHERE state NOT IN ('failed','blocked');
      CREATE UNIQUE INDEX IF NOT EXISTS one_keeper ON jobs((1)) WHERE state IN ('claimed','deploying','verifying','held');
      CREATE TABLE IF NOT EXISTS replies(
        job INTEGER, requester TEXT, details TEXT, replied INTEGER DEFAULT 0, PRIMARY KEY(job,requester));
      CREATE TABLE IF NOT EXISTS inbox(
        id INTEGER PRIMARY KEY CHECK(id=1), wake TEXT, notified INTEGER DEFAULT 0,
        version INTEGER DEFAULT 0, snapshot TEXT);
      INSERT OR IGNORE INTO inbox(id) VALUES(1);
    """)
    return db


def first(db):
    return db.execute("""SELECT * FROM jobs WHERE state IN ('queued','claimed','deploying','verifying','held')
      ORDER BY state='queued', id LIMIT 1""").fetchone()


def project(db):
    # This is the entire Mac-to-web interface. Never copy free text or local identities.
    version, wake, notified = db.execute("SELECT version,wake,notified FROM inbox").fetchone()
    rows = db.execute("""SELECT id,area,substr(sha,1,10) AS sha,state,substr(revision,1,10) AS revision
      FROM jobs ORDER BY CASE state WHEN 'queued' THEN 1 WHEN 'accepted' THEN 2
      WHEN 'blocked' THEN 2 WHEN 'failed' THEN 2 ELSE 0 END,
      CASE WHEN state IN ('accepted','blocked','failed') THEN -id ELSE id END LIMIT 12""")
    data = dict(version=version+1, unconfirmed=bool(wake and not notified),
                waiting=db.execute("SELECT count(*) FROM jobs WHERE state='queued'").fetchone()[0],
                rows=[dict(row) for row in rows])
    db.execute("UPDATE inbox SET version=version+1,snapshot=?", (json.dumps(data, separators=(',', ':')),))


def recipients(db, job):
    return [dict(requester=r[0], **json.loads(r[1])) for r in db.execute(
        "SELECT requester,details FROM replies WHERE job=? AND replied=0", (job,))]


def reserve(db):
    wake = secrets.token_hex(16)
    db.execute("UPDATE inbox SET wake=?,notified=0", (wake,))
    return wake


def mutate(db, command, **a):
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = first(db)
        wake, notified = db.execute("SELECT wake,notified FROM inbox").fetchone()
        result = {}
        if command == "enqueue":
            require(a["area"] in AREAS and re.fullmatch("[a-f0-9]{40}", a["sha"]), "Bad area or revision")
            require(1 <= len(a["smoke"]) <= 3 and all(re.fullmatch(r"/[a-zA-Z0-9_/-]{0,119}", p)
                    for p in a["smoke"]), "Supply one to three public route paths only")
            require(all(0 < len(a[k]) <= 240 and a[k].isprintable()
                        for k in ("requester", "summary", "approval")), "Invalid metadata")
            existing = db.execute("SELECT * FROM jobs WHERE branch=? AND sha=? ORDER BY id DESC LIMIT 1",
                                  (a["branch"], a["sha"])).fetchone()
            retry = a.get("retry")
            if a.get("panel"):
                # Revalidate the exact queue state inside the writer transaction. Another sender
                # may have filed this revision during the checkout and remote checks.
                require((not existing and not retry) or
                        (existing and existing["state"] in ("failed","blocked") and existing["id"] == retry),
                        "Release changed during approval")
                require(not db.execute("SELECT 1 FROM replies WHERE json_extract(details,'$.approval')=? LIMIT 1",
                                       (a["approval"],)).fetchone(), "Approval already used")
            if existing and existing["state"] in ("failed","blocked") and retry:
                require(existing["id"] == retry, "Retry must reference the last failed request")
                existing = None
            elif retry:
                require(existing and existing["retry"] == retry, "No matching retry authorization")
            if existing:
                job, state = existing["id"], existing["state"]
                if state in ("accepted","failed","blocked"):
                    return dict(id=job,state=state,revision=existing["revision"],build=existing["build"])
            else:
                job = db.execute("INSERT INTO jobs(branch,sha,area,created,retry) VALUES(?,?,?,?,?)",
                                 (a["branch"],a["sha"],a["area"],int(time.time()),retry)).lastrowid
                state = "queued"
            details = json.dumps({**{k:a[k] for k in ("summary","smoke","approval","cleanup","path")},
                                  **({"panel":True} if a.get("panel") else {})})
            db.execute("INSERT OR IGNORE INTO replies(job,requester,details) VALUES(?,?,?)",
                       (job,a["requester"],details))
            result.update(id=job, state=state)
            if not row and state == "queued":
                result["wake"] = reserve(db)
            elif wake and not notified:
                result["unconfirmed"] = True
        elif command == "wake":
            require(row and row["state"] == "queued", "Idle or already claimed")
            result["wake"] = reserve(db)
        elif command == "notified":
            require(wake and a["wake"] == wake, "Wake already consumed or replaced")
            db.execute("UPDATE inbox SET notified=1")
        elif command == "claim":
            require(row and row["state"] == "queued" and wake and a["wake"] == wake, "No matching wake")
            # A changed or deleted branch must be deferred, never silently replaced.
            token = secrets.token_hex(16)
            db.execute("UPDATE jobs SET state='claimed',claim=? WHERE id=?", (token,row["id"]))
            db.execute("UPDATE inbox SET wake=NULL,notified=0")
            result.update(id=row["id"], claim=token, branch=row["branch"], sha=row["sha"],
                          recipients=recipients(db,row["id"]))
        elif command == "replied":
            require(db.execute("""UPDATE replies SET replied=1 WHERE job=? AND requester=?
                AND job IN (SELECT id FROM jobs WHERE state IN ('accepted','blocked','failed'))""",
                (a["id"],a["requester"])).rowcount, "No finished reply")
        else:
            require(row and row["state"] in ACTIVE and row["id"] == a["id"] and
                    secrets.compare_digest(row["claim"], a["claim"]), "Wrong claim")
            state, job = row["state"], row["id"]
            if command == "start":
                require(state == "claimed" and re.fullmatch("[0-9a-f]{40}",a["revision"]), "Not ready")
                db.execute("UPDATE jobs SET state='deploying',revision=? WHERE id=?", (a["revision"],job))
                result.update(id=job,state="deploying",revision=a["revision"])
            elif command == "verifying":
                require(state in ("deploying","held") and not row["build"] and
                        row["revision"] == a["revision"], "Wrong release or already published")
                require(re.fullmatch("[0-9a-f]{40}",a["revision"]) and
                        re.fullmatch("[a-zA-Z0-9_-]{1,120}",a["build"]), "Invalid publication")
                db.execute("UPDATE jobs SET state='verifying',revision=?,build=? WHERE id=?",
                           (a["revision"],a["build"],job))
            elif command == "hold":
                db.execute("UPDATE jobs SET state='held' WHERE id=?", (job,))
            else:
                require(command == "finish", "Invalid transition")
                outcome = a["outcome"]
                require((outcome == "accepted" and state in ("verifying","held") and row["build"] and
                         a.get("revision") == row["revision"] and a.get("build") == row["build"]) or
                        (outcome == "blocked" and state == "claimed") or
                        (outcome == "failed" and state == "held" and a.get("reconciled")), "Reconcile before finishing")
                db.execute("UPDATE jobs SET state=?,claim=NULL WHERE id=?", (outcome,job))
                result.update(id=job,state=outcome,recipients=recipients(db,job))
                if first(db):
                    result["next"] = reserve(db)
        project(db)
        return result


def verify_candidate(row, revision):
    require(row and row["state"] == "claimed", "No pending preflight")
    require(remote_tip(row["branch"]) == row["sha"], "Task moved")
    require(git("rev-parse","HEAD") == revision == remote_tip(RELEASE) and
            not git("status","--porcelain"), "Wrong or dirty release")
    git("merge-base","--is-ancestor",row["sha"],revision)



def panel_review(db, requester, branch, native=False):
    """Review only the registered checkout that T3 supplied. No branch or path comes from the web."""
    path = Path.cwd()
    root = Path.home() / ".t3/worktrees/Estio"
    require(path.parent == root and path.resolve() == path, "Use a registered Estio task checkout")
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_./-]{0,159}", branch) and
            not branch.startswith("release/") and native == branch.startswith("t3/dearbuild-"), "Unsupported branch")
    # Validate the linked checkout before Git reads any repository configuration.
    marker = path / ".git"
    require(marker.is_file() and not marker.is_symlink() and marker.stat().st_size < 4096, "Missing worktree binding")
    line = marker.read_text().strip()
    admin = Path(line[len("gitdir: "):])
    require(line.startswith("gitdir: ") and admin.parent == Path.home() / "Projects/Estio/.git/worktrees"
            and admin.resolve() == admin and (admin / "gitdir").read_text().strip() == str(marker),
            "Wrong worktree binding")
    sha = git("rev-parse","HEAD")
    args = argparse.Namespace(command="enqueue",sha=sha,requester=requester,cleanup="held")
    check_checkout(args)
    require(args.branch == branch and re.fullmatch("[a-f0-9]{40}",sha), "Wrong branch")
    common = Path(git("rev-parse","--path-format=absolute","--git-common-dir"))
    require(common == Path.home() / "Projects/Estio/.git", "Wrong repository")
    receipt = common / "estio-worktree-closeout" / (hashlib.sha256(os.fsencode(path)).hexdigest()+".json")
    record = json.loads(receipt.read_text())
    require(record["t3"] and record["session"] == requester, "Wrong T3 owner")
    base = remote_tip(RELEASE)
    require(re.fullmatch("[a-f0-9]{40}",base), "Invalid release")
    merge = git("merge-base",base,sha)
    commits = int(git("rev-list","--count",base+".."+sha))
    git("diff","--no-ext-diff","--check",merge,sha)
    files = git("diff","--no-ext-diff","--name-only","-z",merge,sha).count("\0")
    current = db.execute("SELECT id,state FROM jobs WHERE branch=? AND sha=? ORDER BY id DESC LIMIT 1",
                         (branch,sha)).fetchone()
    key = [record["git_id"],record["checkout_id"],requester,branch,sha,base,dict(current) if current else None]
    result = dict(branch=branch,head=sha,base=base,commits=commits,files=files,
                  binding=hashlib.sha256(json.dumps(key).encode()).hexdigest())
    if current:
        result["job"] = dict(current)
    return result


def panel_submit(db, args):
    candidate = panel_review(db,args.requester,args.branch,getattr(args,"native",False))
    if getattr(args,"native",False):
        require(candidate.get("job"), "No prior handoff")
    if not args.approval:
        return dict(report=candidate)
    previous = candidate.get("job")
    require(args.binding == candidate["binding"] and
            ((candidate["commits"] and candidate["files"]) or (previous and previous["state"] == "failed")),
            "Review changed or no changes")
    require(not previous or previous["state"] in ("failed","blocked"), "Already requested")
    require(re.fullmatch("[a-f0-9-]{36}",args.approval), "Missing approval reference")
    # Keep the existing checkout disposition. This operation never enrolls or deletes a checkout.
    result = mutate(db,"enqueue",sha=candidate["head"],branch=args.branch,requester=args.requester,
                    approval="DearBuild Work "+args.approval,summary="Approved from DearBuild Work",
                    area="Estio",cleanup="held",path=str(Path.cwd()),smoke=["/api/version","/api/health"],
                    retry=previous["id"] if previous else None, panel=True)
    candidate["job"] = dict(id=result["id"],state=result["state"])
    return dict(report=candidate,**({"wake":result["wake"]} if "wake" in result else {}))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("enqueue")
    for field in ("sha","requester","approval","summary"):
        add.add_argument("--"+field, required=True)
    add.add_argument("--retry", type=int)
    add.add_argument("--area", choices=AREAS, required=True)
    add.add_argument("--cleanup", choices=["enrolled","held","excluded"], required=True)
    add.add_argument("--smoke", action="append", required=True)
    panel = commands.add_parser("panel")
    panel.add_argument("--requester",required=True)
    panel.add_argument("--branch",required=True)
    panel.add_argument("--approval")
    panel.add_argument("--binding")
    panel.add_argument("--native",action="store_true")
    commands.add_parser("status")
    commands.add_parser("wake")
    for cmd in ("notified","claim"):
        commands.add_parser(cmd).add_argument("--wake", required=True)
    for cmd in ("start","verifying","hold","finish","replied","recover"):
        sub = commands.add_parser(cmd)
        sub.add_argument("--id", type=int, required=True)
        if cmd == "replied":
            sub.add_argument("--requester", required=True)
        elif cmd != "recover":
            sub.add_argument("--claim", required=True)
        if cmd == "start":
            sub.add_argument("--revision", required=True)
        if cmd in ("verifying","finish"):
            sub.add_argument("--revision", required=cmd=="verifying")
            sub.add_argument("--build", required=cmd=="verifying")
        if cmd == "finish":
            sub.add_argument("--outcome", choices=["accepted","blocked","failed"], required=True)
            sub.add_argument("--reconciled",action="store_true")
    args = parser.parse_args()
    if args.command not in ("status","wake","notified","panel"):
        check_checkout(args)
    db = connect(ROOT)
    if args.command == "panel":
        print(json.dumps(panel_submit(db,args)))
        return
    if args.command == "status":
        print(db.execute("SELECT snapshot FROM inbox").fetchone()[0] or "No requests")
        pending = db.execute("""SELECT DISTINCT job FROM replies JOIN jobs ON job=id
            WHERE replied=0 AND state IN ('accepted','blocked','failed')""")
        print("Outstanding replies for requests", [r[0] for r in pending])
        return
    if args.command == "recover":
        row = db.execute("SELECT * FROM jobs WHERE id=?", (args.id,)).fetchone()
        require(row, "Unknown request")
        result = {**dict(row), "recipients":recipients(db,args.id)}
    else:
        if args.command == "start":
            verify_candidate(first(db), args.revision)
        result = mutate(db,**vars(args))
        if args.command == "claim":
            try:
                result["remoteMatches"] = remote_tip(result["branch"]) == result["sha"]
            except (ValueError, subprocess.SubprocessError):
                result["remoteMatches"] = False
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, sqlite3.Error, subprocess.SubprocessError) as error:
        raise SystemExit(str(error))
