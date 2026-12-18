#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }

action=${1:-}
case "$action:$#" in
  bootstrap:2|start:1|stop:1|verify:1) ;;
  *) fail "Usage: $0 bootstrap /path/to/structure.dump | start | stop | verify" ;;
esac
[[ $(uname -s) == Darwin && $EUID -ne 0 ]] || fail 'Run as a regular macOS user.'

script_dir=$(cd "$(dirname "$0")" && pwd -P)
root="$HOME/.config/estio/postgres-dev"
data="$root/data"
socket="$root/socket"
port=55432
database=estio_dev
os_user=$(id -un)
[[ $os_user =~ ^[a-zA-Z0-9_.-]+$ && $root =~ ^/[a-zA-Z0-9_./-]+$ ]] ||
  fail 'The local username and home path must use plain pathname characters.'
# macOS sun_path has 104 bytes including the terminator.
socket_file="$socket/.s.PGSQL.$port"
(( ${#socket_file} < 104 )) || fail 'The local Unix socket path is too long.'

pg_bin=
for prefix in /opt/homebrew /usr/local; do
  candidate="$prefix/opt/postgresql@17/bin"
  if [[ -x "$candidate/postgres" ]]; then
    pg_bin="$candidate"
    break
  fi
done
[[ -n $pg_bin ]] || fail 'Install Homebrew postgresql@17 first.'
pg() {
  local tool=$1
  shift
  env -i PATH=/usr/bin:/bin LC_ALL=C "$pg_bin/$tool" "$@"
}
[[ $(pg postgres --version) == *' 17.'* ]] || fail 'Expected PostgreSQL 17.'

if [[ $action == bootstrap ]]; then
  mkdir -p "$root"
fi
[[ -d $root && -O $root && $(cd "$root" && pwd -P) == "$root" ]] ||
  fail "Expected an owned directory at $root."
[[ $(stat -f %Lp "$root") == 700 ]] || fail "Expected mode 0700 on $root."
mkdir "$root/lock" 2>/dev/null || fail "Another dev command is active or $root/lock is stale."
scratch=
cleanup() {
  if [[ -n $scratch ]]; then
    rm -f "$scratch/archive.dump" "$scratch/archive.toc" "$scratch/restore.sql"       "$scratch/database.env" "$scratch/bootstrap.log"
    rmdir "$scratch"
  fi
  rmdir "$root/lock"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

sql() {
  local role=$1 db=$2
  shift 2
  pg psql -X -w -v ON_ERROR_STOP=1 -h "$socket" -p "$port" -U "$role" -d "$db" "$@"
}

admin_sql() { sql estio_dev_admin "$@"; }

check_cluster() {
  [[ -f $root/estio-dev-v1 && -d $data && ! -L $data &&
    -d $socket && ! -L $socket && $(stat -f %Lp "$socket") == 700 &&
    $(<"$data/PG_VERSION") == 17 ]] || fail "Expected an initialized Estio dev cluster at $root."
}

check_server() {
  [[ $(admin_sql postgres -Atc "SELECT current_setting('data_directory')
    WHERE inet_server_addr() IS NULL AND current_setting('listen_addresses') = ''
      AND current_setting('unix_socket_directories') = '$socket'
      AND current_setting('port') = '$port'") == "$data" ]] ||
    fail 'The private socket does not lead to the expected dev cluster.'
}

start_server() {
  check_cluster
  if ! pg pg_ctl -D "$data" status >/dev/null; then
    pg pg_ctl -D "$data" -w -l "$root/server.log"       -o "-h '' -k $socket -p $port -c unix_socket_permissions=0700 -c hba_file=$data/pg_hba.conf -c ident_file=$data/pg_ident.conf" start
  fi
  check_server
}

verify_database() {
  check_cluster
  check_server
  admin_sql "$database" -q --file="$script_dir/dev-verify.sql"
  sql estio_dev "$database" -q --file="$script_dir/dev-verify-app.sql"
  printf '%s\n' 'Verified PostgreSQL 17, private socket, extensions, roles and both synthetic tenants.'
}

case "$action" in
  start) start_server ;;
  stop)
    check_cluster
    if pg pg_ctl -D "$data" status >/dev/null; then
      check_server
      pg pg_ctl -D "$data" -w -m fast stop
    else
      printf '%s\n' 'Estio dev PostgreSQL is stopped.'
    fi
    ;;
  verify) verify_database ;;
  bootstrap)
    [[ -f $2 && -r $2 ]] || fail 'Supply the approved schema-only custom archive.'
    scratch=$(mktemp -d "$root/bootstrap.XXXXXX")
    cp "$2" "$scratch/archive.dump"
    pg pg_restore --list "$scratch/archive.dump" > "$scratch/archive.toc"
    # Check before --schema-only could hide an unsuitable archive's data entries.
    if grep -Eq '^[0-9]+; [0-9]+ [0-9]+ (TABLE DATA |MATERIALIZED VIEW DATA |SEQUENCE SET |BLOBS? |LARGE OBJECT|SUBSCRIPTION|FOREIGN DATA WRAPPER|FOREIGN TABLE|SERVER |USER MAPPING|EVENT TRIGGER)' "$scratch/archive.toc"; then
      fail 'Archive contains data or objects outside the local schema contract.'
    fi
    digest=$(shasum -a 256 < "$scratch/archive.dump")
    receipt="estio-dev-v1:${digest%% *}"
    if [[ ! -f $root/estio-dev-v1 ]]; then
      [[ ! -e $data && ! -L $data && ! -e $socket && ! -L $socket ]] ||
        fail 'The dev directory has incomplete state. Inspect it before retrying.'
      pg initdb -D "$data" -U estio_dev_admin --encoding=UTF8 --locale=C         --auth-local=peer --auth-host=reject > "$root/init.log"
      mkdir "$socket"
      cat >> "$data/postgresql.conf" <<CONF

listen_addresses = ''
port = $port
unix_socket_directories = '$socket'
unix_socket_permissions = 0700
CONF
      printf '%s\n' 'local all all peer map=estio_dev' > "$data/pg_hba.conf"
      printf 'estio_dev %s estio_dev_admin\nestio_dev %s estio_dev\n' "$os_user" "$os_user" > "$data/pg_ident.conf"
      touch "$root/estio-dev-v1"
    fi
    start_server
    if [[ $(admin_sql postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$database'") != 1 ]]; then
      admin_sql postgres -q -c 'CREATE DATABASE estio_dev TEMPLATE template0'
    fi
    existing=$(admin_sql "$database" -Atc "SELECT shobj_description(oid, 'pg_database')
      FROM pg_database WHERE datname = current_database()")
    if [[ -z $existing ]]; then
      # Schema filtering omits the archive's CREATE SCHEMA entries. Setup creates the two namespaces.
      pg pg_restore --schema-only --no-owner --no-privileges -n public -n studio         -f "$scratch/restore.sql" "$scratch/archive.dump"
      if ! admin_sql "$database" -q --single-transaction --set="receipt=$receipt"         --file="$script_dir/dev-bootstrap.sql" --file="$scratch/restore.sql"         --file="$script_dir/dev-seed.sql" > "$scratch/bootstrap.log" 2>&1; then
        mv -f "$scratch/bootstrap.log" "$root/bootstrap.log"
        fail "Schema bootstrap rolled back. See $root/bootstrap.log."
      fi
    elif [[ $existing != "$receipt" ]]; then
      fail 'The dev database already uses a different archive. Existing local changes were preserved.'
    fi
    verify_database
    # Encode slashes for Prisma's Unix socket query parameter.
    encoded_socket=${socket//\//%2F}
    url="postgresql://estio_dev@localhost:$port/$database?host=$encoded_socket&schema=public"
    printf "export DATABASE_URL='%s'\nexport DIRECT_URL='%s'\n" "$url" "$url" > "$scratch/database.env"
    mv -f "$scratch/database.env" "$root/database.env"
    printf 'Private database environment file: %s\n' "$root/database.env"
    ;;
esac
