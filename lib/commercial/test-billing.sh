#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH
unset DIRECT_URL PGHOSTADDR PGSERVICE PGPORT PGPASSWORD PGUSER
PGHOST=$(mktemp -d /tmp/billingpg.XXXXXX)
export PGHOST PGDATABASE=postgres
trap 'pg_ctl -D "$PGHOST/data" -m fast stop >/dev/null || true; rm -rf "$PGHOST"' EXIT
initdb -D "$PGHOST/data" -A trust >/dev/null
pg_ctl -D "$PGHOST/data" -o "-k $PGHOST -h ''" -l "$PGHOST/server.log" start >/dev/null
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
create type "AuthRealm" as enum ('estio','substo');
create type "PlatformRole" as enum ('STANDARD','PLATFORM_ADMIN');
create type "UserRole" as enum ('ADMIN','MEMBER');
create table "User"(id text primary key,"authRealm" "AuthRealm",email text,"clerkId" text,name text,"firstName" text,"lastName" text,"createdAt" timestamp default now(),"platformRole" "PlatformRole");
create table "Location"(id text primary key,"authRealm" "AuthRealm",name text);
create table "_LocationToUser" ("A" text,"B" text);
create table "UserLocationRole" ("locationId" text,"userId" text,role "UserRole");
insert into "User"(id,"authRealm",email,"clerkId","platformRole") values
 ('p','estio','platform@example.org','platform','PLATFORM_ADMIN'),
 ('a','estio','one@example.org','adminA','STANDARD'),
 ('b','substo','one@example.org','adminB','STANDARD'),
 ('c','substo','two@example.org','memberC','STANDARD');
insert into "Location" values ('A','estio','Agency'),('B','substo','Brand B'),('D','substo','Brand D');
insert into "_LocationToUser" values ('A','a'),('B','b'),('D','b'),('B','c');
insert into "UserLocationRole" values ('A','a','ADMIN'),('B','b','ADMIN'),('D','b','ADMIN'),('B','c','MEMBER');
SQL
psql -Xq -v ON_ERROR_STOP=1 -f prisma/migrations/20261224080000_platform_access/migration.sql
psql -Xq -v ON_ERROR_STOP=1 -f prisma/migrations/20270101030000_access_billing/migration.sql
export DATABASE_URL="postgresql://$(id -un)@localhost/postgres?host=$PGHOST" NODE_ENV=test
node_modules/.bin/tsx --test lib/commercial/billing.integration.ts
