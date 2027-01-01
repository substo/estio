#!/bin/bash
set -eu
# Prefer PostgreSQL 17 when available.
export PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH
unset PGHOSTADDR PGPORT PGSERVICE PGUSER PGPASSWORD PGPASSFILE PGOPTIONS DIRECT_URL
export PGHOST=$(mktemp -d /tmp/accesspg.XXXXXX) PGDATABASE=postgres
initdb -D "$PGHOST/data" -A trust >/dev/null
pg_ctl -D "$PGHOST/data" -o "-k $PGHOST -h ''" -l "$PGHOST/server.log" start
trap 'pg_ctl -D "$PGHOST/data" stop; rm -rf "$PGHOST"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create type "AuthRealm" as enum ('estio','substo');
create type "PlatformRole" as enum ('STANDARD','PLATFORM_ADMIN');
create type "UserRole" as enum ('ADMIN','MEMBER');
create type "LocationInvitationStatus" as enum ('PENDING','ACCEPTED','REVOKED');
create table "User"(id text primary key,"authRealm" "AuthRealm",email text,"clerkId" text unique,name text,"firstName" text,"lastName" text,
  "createdAt" timestamp default now(),"updatedAt" timestamp,"platformRole" "PlatformRole" default 'STANDARD',unique("authRealm",email));
alter table "User" add "googleSyncEnabled" boolean,add "googleAutoSyncEnabled" boolean,add "googleAutoSyncLeadCapture" boolean,
  add "googleAutoSyncContactForm" boolean,add "googleAutoSyncWhatsAppInbound" boolean,add "googleAutoSyncMode" text,
  add "googleAutoSyncPushUpdates" boolean,add "outlookSyncEnabled" boolean,add phone text,add "timeZone" text;
create table "Location"(id text primary key,name text,"authRealm" "AuthRealm","autoCreatedForUserId" text unique,
  "isPlatformMaster" boolean default false,"createdAt" timestamp default now(),"updatedAt" timestamp);
alter table "Location" add "websitePublished" boolean,add "smsRelayEnabled" boolean,add "whatsappProviderMode" text,
  add "publicListingUrlMode" text,add "legacyCrmLeadEmailEnabled" boolean,add "legacyCrmLeadEmailSenders" text[],
  add "legacyCrmLeadEmailSenderDomains" text[],add "legacyCrmLeadEmailSubjectPatterns" text[],
  add "legacyCrmLeadEmailPinConversation" boolean,add "legacyCrmLeadEmailAutoProcess" boolean,
  add "legacyCrmLeadEmailAutoDraftFirstContact" boolean;
create table "_LocationToUser"("A" text references "Location","B" text references "User",primary key("A","B"));
create type "ContactAccessScope" as enum ('ASSIGNED_ONLY','LOCATION_WIDE');
create table "UserLocationRole"(id text primary key,"userId" text references "User","locationId" text references "Location",
  role "UserRole","invitedById" text,"invitedAt" timestamp,"contactAccessScope" "ContactAccessScope" default 'ASSIGNED_ONLY',
  "updatedAt" timestamp,"createdAt" timestamp default now(),unique("userId","locationId"));
create table "LocationInvitation"(id text primary key,"authRealm" "AuthRealm","locationId" text references "Location",email text,
  role "UserRole",status "LocationInvitationStatus" default 'PENDING',"invitedById" text,"acceptedById" text,
  "acceptedAt" timestamp,"revokedAt" timestamp,"clerkInvitationId" text,"createdAt" timestamp default now(),
  "updatedAt" timestamp,unique("locationId",email));
create table "Contact"(id text primary key,"clerkUserId" text unique,"locationId" text references "Location");
insert into "User"(id,"authRealm",email,"clerkId","platformRole") values ('a','estio','test@example.org','user_admin','PLATFORM_ADMIN'),('b','substo','test@example.org','user_old','STANDARD');
insert into "Location"(id,name,"authRealm") values ('legacy','Legacy','substo');
insert into "_LocationToUser" values ('legacy','b');
insert into "UserLocationRole"(id,"userId","locationId",role) values ('legacy','b','legacy','MEMBER');
SQL
psql -X -v ON_ERROR_STOP=1 -f prisma/migrations/20261224080000_platform_access/migration.sql
for migration in prisma/migrations/20270101*access*/migration.sql; do
  psql -X -v ON_ERROR_STOP=1 -f "$migration"
done
export DATABASE_URL="postgresql://$USER@localhost/postgres?host=$PGHOST" NODE_ENV=test
file=lib/access/db.integration.ts
if [[ "${ACCESS_RECOVERY_TEST:-0}" == 1 ]]; then
  file=lib/access/recovery.integration.ts
elif [[ "${ACCESS_LAUNCH_TEST:-0}" == 1 ]]; then
  file=lib/access/launch.integration.ts
fi
node_modules/.bin/tsx --test "$@" "$file"
