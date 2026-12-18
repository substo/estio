-- Studio Trends phase 5 device consent fixture: Locations, people, Mac devices and Android relay stand-ins.
-- Applied after crm-fixture.sql, every Studio migration through 20261219305000_studio_trends_relay and crm-fixture-writes.sql.
-- Synthetic data only. No network, no providers, no real devices.
\o /dev/null
-- Stand-ins for the CRM tables the Android identity reads (Prisma owns the real ones). Only the columns the migration reads exist.
create table public."SmsRelayDevice" (
  id text primary key, "locationId" text not null references public."Location"(id) on delete cascade, label text not null,
  platform text not null default 'android', paired boolean not null default false, "tunnelRevokedAt" timestamp(3), "appVersion" text,
  status text not null default 'offline', "createdAt" timestamp(3) not null default current_timestamp
);
create table public."DeviceTunnelBinding" (
  id text primary key, "deviceId" text not null unique references public."SmsRelayDevice"(id) on delete cascade,
  "locationId" text not null, status text not null default 'offline', "lastSeenAt" timestamp(3)
);

select public.test_location('dv-est-a', 'estio', 'Devices Estio A');
select public.test_location('dv-est-b', 'estio', 'Devices Estio B');
select public.test_location('dv-sub-a', 'substo', 'Devices Substo A');
select public.test_location('dv-off', 'estio', 'Devices Estio off');
select public.test_location('dv-conc', 'estio', 'Devices concurrency');

select public.test_member('dv-est-a', 'dv_owner', 'member');
select public.test_member('dv-est-a', 'dv_owner2', 'member');
select public.test_member('dv-est-a', 'dv_admin', 'admin');
select public.test_member('dv-est-a', 'dv_other', 'member');
select public.test_member('dv-est-a', 'dv_removed', 'member');
select public.test_member('dv-est-b', 'dv_owner_b', 'member');
select public.test_member('dv-est-b', 'dv_admin_b', 'admin');
select public.test_member('dv-sub-a', 'dv_sub_admin', 'admin');
-- The same Clerk id in both realms: a member in each. Realms never mix.
select public.test_member('dv-est-a', 'dv_dual', 'member');
select public.test_member('dv-sub-a', 'dv_dual', 'member');
select public.test_member('dv-off', 'dv_owner', 'member');
select public.test_member('dv-off', 'dv_admin', 'admin');
select public.test_member('dv-conc', 'dc_owner', 'member');
select public.test_member('dv-conc', 'dc_admin', 'admin');

select studio.studio_trends_set_enabled('dv-est-a', 'estio', 'dv_admin', true, 0);
select studio.studio_trends_set_enabled('dv-est-b', 'estio', 'dv_admin_b', true, 0);
select studio.studio_trends_set_enabled('dv-sub-a', 'substo', 'dv_sub_admin', true, 0);
select studio.studio_trends_set_enabled('dv-conc', 'estio', 'dc_admin', true, 0);
-- dv-off has no settings row: Trends is off there.

-- Mac companions. Fixed ids so tests can name them. token_hash is a SHA-256 hex string; seen_at is fresh.
-- Each reports the Trends browser capability (protocol 1, both operations, a profile id), as the companion's heartbeat does.
insert into studio.studio_devices(id, location_id, app, name, token_hash, request_id, created_by, seen_at, platform, report) values
  ('d0000000-0000-4000-8000-000000000001', 'dv-est-a', 'estio', 'Owner Mac', repeat('1', 64), gen_random_uuid(), 'dv_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000002', 'dv-est-a', 'estio', 'Admin Mac', repeat('2', 64), gen_random_uuid(), 'dv_admin', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000003', 'dv-est-b', 'estio', 'Estio B Mac', repeat('3', 64), gen_random_uuid(), 'dv_owner_b', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000004', 'dv-sub-a', 'substo', 'Substo Mac', repeat('4', 64), gen_random_uuid(), 'dv_dual', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000005', 'dv-est-a', 'estio', 'Second owner Mac', repeat('5', 64), gen_random_uuid(), 'dv_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000006', 'dv-est-a', 'estio', 'Removed member Mac', repeat('6', 64), gen_random_uuid(), 'dv_removed', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000007', 'dv-est-a', 'estio', 'Dual Mac', repeat('7', 64), gen_random_uuid(), 'dv_dual', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000008', 'dv-off', 'estio', 'Off Mac', repeat('8', 64), gen_random_uuid(), 'dv_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000009', 'dv-est-a', 'estio', 'Owner Mac Three', repeat('9', 64), gen_random_uuid(), 'dv_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000010', 'dv-est-a', 'estio', 'Owner Mac Four', repeat('a', 64), gen_random_uuid(), 'dv_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-0000000000c2', 'dv-conc', 'estio', 'Concurrency Mac 2', repeat('d', 64), gen_random_uuid(), 'dc_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-0000000000c3', 'dv-conc', 'estio', 'Concurrency Mac 3', repeat('e', 64), gen_random_uuid(), 'dc_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-0000000000c4', 'dv-conc', 'estio', 'Concurrency Mac 4', repeat('f', 64), gen_random_uuid(), 'dc_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-0000000000c5', 'dv-conc', 'estio', 'Concurrency Mac 5', repeat('b', 64), gen_random_uuid(), 'dc_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-0000000000c6', 'dv-conc', 'estio', 'Concurrency Mac 6', repeat('a', 63) || 'b', gen_random_uuid(), 'dc_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-0000000000c1', 'dv-conc', 'estio', 'Concurrency Mac', repeat('c', 64), gen_random_uuid(), 'dc_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}');

-- Macs for the relay: one that reports trendsRelay protocol 1, one that reports nothing, one that reports protocol 0 (too old to count).
insert into studio.studio_devices(id, location_id, app, name, token_hash, request_id, created_by, seen_at, platform, report) values
  ('d0000000-0000-4000-8000-000000000011', 'dv-est-a', 'estio', 'Relay Mac', repeat('1', 63) || '2', gen_random_uuid(), 'dv_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"},"trendsRelay":{"protocolVersion":1}}'),
  ('d0000000-0000-4000-8000-000000000012', 'dv-est-a', 'estio', 'Plain Mac', repeat('1', 63) || '3', gen_random_uuid(), 'dv_owner', clock_timestamp(), 'macOS', '{"trendsBrowser":{"protocolVersion":1,"operations":["local_browser_share","local_browser_read"],"profileId":"11111111-1111-4111-8111-111111111111","profile":"ready"}}'),
  ('d0000000-0000-4000-8000-000000000013', 'dv-est-a', 'estio', 'Admin relay Mac', repeat('1', 63) || '4', gen_random_uuid(), 'dv_admin', clock_timestamp(), 'macOS', '{"trendsRelay":{"protocolVersion":1}}');

-- Android relays: a paired online one, an offline one, an iPhone, one in another Location, one with a revoked tunnel.
insert into public."SmsRelayDevice"(id, "locationId", label, platform, paired, "tunnelRevokedAt", "appVersion") values
  ('android-dv-a-0001', 'dv-est-a', 'Office Android', 'android', true, null, '1.1'),
  ('android-dv-a-0002', 'dv-est-a', 'Offline Android', 'android', true, null, '1.1'),
  ('ios-dv-a-000001', 'dv-est-a', 'Office iPhone', 'ios', true, null, '1.1'),
  ('android-dv-b-0001', 'dv-est-b', 'B Android', 'android', true, null, '1.1'),
  ('android-dv-a-0003', 'dv-est-a', 'Revoked Android', 'android', true, current_timestamp, '1.1'),
  ('android-dv-a-0004', 'dv-est-a', 'Unbound Android', 'android', true, null, '1.1'),
  -- Online Androids that cannot carry relay streams: an older app, and one that never reported a version.
  ('android-dv-a-0005', 'dv-est-a', 'Old app Android', 'android', true, null, '1.0'),
  ('android-dv-a-0006', 'dv-est-a', 'Silent Android', 'android', true, null, null),
  ('android-dv-a-0007', 'dv-est-a', 'Newer Android', 'android', true, null, '2.0.1-beta');
insert into public."DeviceTunnelBinding"(id, "deviceId", "locationId", status, "lastSeenAt") values
  ('bind-dv-a-0001', 'android-dv-a-0001', 'dv-est-a', 'online', current_timestamp at time zone 'UTC'),
  ('bind-dv-a-0002', 'android-dv-a-0002', 'dv-est-a', 'offline', (current_timestamp at time zone 'UTC') - interval '10 minutes'),
  ('bind-dv-a-0003', 'ios-dv-a-000001', 'dv-est-a', 'online', current_timestamp at time zone 'UTC'),
  ('bind-dv-b-0001', 'android-dv-b-0001', 'dv-est-b', 'online', current_timestamp at time zone 'UTC'),
  ('bind-dv-a-0004', 'android-dv-a-0003', 'dv-est-a', 'online', current_timestamp at time zone 'UTC'),
  ('bind-dv-a-0005', 'android-dv-a-0005', 'dv-est-a', 'online', current_timestamp at time zone 'UTC'),
  ('bind-dv-a-0006', 'android-dv-a-0006', 'dv-est-a', 'online', current_timestamp at time zone 'UTC'),
  ('bind-dv-a-0007', 'android-dv-a-0007', 'dv-est-a', 'online', current_timestamp at time zone 'UTC');

-- Match the existing runtime privileges for the tables the services above read; the Trends device tables get none.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'estio_app') then
    execute 'grant select on public."SmsRelayDevice", public."DeviceTunnelBinding" to estio_app';
  end if;
end $$;
\o
