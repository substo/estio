#!/usr/bin/env bash
# Real CRM actions and routing. Each role starts a new process on a disposable Unix socket.
set -euo pipefail
cd "$(dirname "$0")/.."
unset DIRECT_URL NODE_OPTIONS PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/reply-workflow.XXXXXX)
export PGHOST="$tmp" PGUSER=workflow_test PGPORT=57344 PGDATABASE=postgres
initdb -D "$tmp/data" -U "$PGUSER" -A trust --no-sync --locale=C -E UTF8 > "$tmp/setup.log"
pg_ctl -D "$tmp/data" -o "-h '' -p $PGPORT -k $tmp -c shared_buffers=12MB -c timezone=UTC" -l "$tmp/server.log" -w start
trap 'pg_ctl -D "$tmp/data" -m fast -w stop && python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/postgres?host=$tmp&connection_limit=3"
export NODE_ENV=test DIRECT_URL="$DATABASE_URL"
node_modules/.bin/prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script | psql -X -v ON_ERROR_STOP=1 > "$tmp/tables.log"
psql -X -v ON_ERROR_STOP=1 -f prisma/migrations/20261231090200_outreach_activation/migration.sql
# Only these two read paths live outside the Prisma schema.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE access_request (realm text, subject text, state text, PRIMARY KEY (realm, subject));
CREATE SCHEMA studio;
CREATE TABLE studio.platform_profile_deletions (app text, clerk_user_id text);
SQL

# The real provider adapter constructs the prompt and invokes this executable.
# Nothing from the shell's personal account, API key or existing settings enters this run.
cat > "$tmp/fixture-cli" <<'JS'
#!/usr/bin/env node
const fs = require("node:fs");
const assert = require("node:assert/strict");
const args = process.argv.slice(2);
assert.equal(args.at(-3), "--output-last-message");
assert.ok(args.includes("--ephemeral") && args.includes("read-only"));
assert.equal(args.includes('web_search="live"'), false);
fs.appendFileSync(process.env.PROMPT_FILE, JSON.stringify(args.at(-1)) + "\n");
fs.writeFileSync(args.at(-2), "Synthetic reply for staff review.");
JS
chmod 700 "$tmp/fixture-cli"
key=$(node -e 'console.log(JSON.stringify({fixture:require("node:crypto").randomBytes(32).toString("base64")}))')
for role in admin member; do
    env -i PATH="$PATH" HOME="$tmp" TMPDIR="$tmp" NODE_ENV=test \
        DATABASE_URL="$DATABASE_URL" DIRECT_URL="$DATABASE_URL" SUBSTO_APP_HOSTS=substo.com \
        SETTINGS_ENCRYPTION_KEYS="$key" SETTINGS_ENCRYPTION_PRIMARY_KEY_ID=fixture \
        CODEX_CLI_PATH="$tmp/fixture-cli" CHATGPT_SUBSCRIPTION_TRANSPORT=codex_cli \
        PROMPT_FILE="$tmp/$role.jsonl" WORKFLOW_ROLE="$role" \
        node_modules/.bin/tsx --test lib/conversations/reply-workflow.postgres.ts
done
