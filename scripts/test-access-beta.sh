#!/bin/bash
set -eu
# Prefer PostgreSQL 17 when available.
export PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH
export PGHOST=$(mktemp -d /tmp/accesspg.XXXXXX) PGDATABASE=postgres
initdb -D "$PGHOST/data" -A trust >/dev/null
pg_ctl -D "$PGHOST/data" -o "-k $PGHOST -h ''" -l "$PGHOST/server.log" start
trap 'pg_ctl -D "$PGHOST/data" stop; rm -rf "$PGHOST"' EXIT
psql -v ON_ERROR_STOP=1 <<'SQL'
create type "AuthRealm" as enum ('estio','substo');
create type "PlatformRole" as enum ('STANDARD','PLATFORM_ADMIN');
create table "User"(id text,"authRealm" "AuthRealm",email text,"clerkId" text,name text,"firstName" text,"lastName" text,"createdAt" timestamp default now(),"platformRole" "PlatformRole");
insert into "User"(id,"authRealm",email,"clerkId","platformRole") values ('a','estio','test@example.org','user_admin','PLATFORM_ADMIN'),('b','substo','test@example.org','user_old','STANDARD');
SQL
psql -v ON_ERROR_STOP=1 -f prisma/migrations/20261224080000_platform_access/migration.sql
export DATABASE_URL="postgresql://$USER@localhost/postgres?host=$PGHOST" NODE_ENV=test
node_modules/.bin/tsx --test lib/access/db.integration.ts
