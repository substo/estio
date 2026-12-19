-- Studio Trends phase 5 device consent: real SQL assertions. Every check raises on failure (psql runs with ON_ERROR_STOP).
-- Run after every Studio migration through 20261219305000_studio_trends_relay, crm-fixture-writes.sql and trends-devices-fixture.sql.
-- Runs as the database owner, so it also works on a cluster without the app role or the legacy roles.
-- No network, no providers, no real devices. Ciphertexts below are inert test strings.
create schema dt;

create function dt.eq(p_label text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'ASSERT FAILED [%]: got <%> want <%>', p_label, p_got, p_want; end if;
end $$;
create function dt.err(p_label text, p_sql text, p_state text, p_msg text default null) returns void language plpgsql as $$
declare v_state text; v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state then raise exception 'ASSERT FAILED [%]: SQLSTATE % (%), want %', p_label, v_state, v_msg, p_state; end if;
    if p_msg is not null and v_msg <> p_msg then raise exception 'ASSERT FAILED [%]: message <%> want <%>', p_label, v_msg, p_msg; end if;
    return;
  end;
  raise exception 'ASSERT FAILED [%]: no error, want SQLSTATE %', p_label, p_state;
end $$;

create table dt.ids (name text primary key, location_id text not null, id uuid not null);
create function dt.gid(p_name text) returns uuid language sql as $$ select id from dt.ids where name = p_name $$;
create function dt.gver(p_name text) returns bigint language sql as $$ select version from studio.studio_trends_device_grants where id = dt.gid(p_name) $$;
create function dt.lstate(p_name text) returns text language sql as $$
  select coalesce(stop_reason, 'active') from studio.studio_trends_device_leases where id = dt.gid(p_name) $$;
create function dt.ok(p_label text, p jsonb) returns jsonb language plpgsql as $$
begin if p->>'ok' is distinct from 'true' then raise exception 'ASSERT FAILED [%]: expected ok, got %', p_label, p; end if; return p; end $$;
create function dt.denied(p_label text, p jsonb, p_reason text) returns jsonb language plpgsql as $$
begin
  if p->>'ok' is distinct from 'false' or p->>'reason' is distinct from p_reason then raise exception 'ASSERT FAILED [%]: expected denial %, got %', p_label, p_reason, p; end if;
  return p;
end $$;

create function dt.ops() returns text[] language sql as $$ select array['local_browser_share','local_browser_read','device_relay','cloud_browser'] $$;
create function dt.mac(n int) returns text language sql as $$ select format('d0000000-0000-4000-8000-%s', lpad(n::text, 12, '0')) $$;
create function dt.grant(p_name text, p_loc text, p_app text, p_user text, p_kind text, p_device text, p_op text, p_platforms text[], p_dest text[],
  p_days int default 7, p_bytes bigint default 1048576, p_seconds int default 3600, p_requests int default 100, p_conn text default null) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  r := studio.studio_trends_device_grant_create(p_loc, p_app, p_user, p_conn, p_kind, p_device, p_op, p_platforms, p_dest,
    clock_timestamp() + make_interval(days => p_days), p_bytes, p_seconds, p_requests);
  if r->>'ok' = 'true' then
    insert into dt.ids values (p_name, p_loc, (r->'grant'->>'id')::uuid) on conflict (name) do update set id = excluded.id, location_id = excluded.location_id;
  end if;
  return r;
end $$;
create function dt.open(p_name text, p_loc text, p_app text, p_user text, p_grant text, p_session text, p_platform text,
  p_verified boolean default true, p_version bigint default null) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  r := studio.studio_trends_device_lease_open(p_loc, p_app, p_user, dt.gid(p_grant), coalesce(p_version, dt.gver(p_grant)), p_session, p_platform, null, p_verified, dt.ops());
  if r->>'ok' = 'true' then
    insert into dt.ids values (p_name, p_loc, (r->'lease'->>'id')::uuid) on conflict (name) do update set id = excluded.id, location_id = excluded.location_id;
  end if;
  return r;
end $$;
create function dt.renew(p_lease text, p_loc text, p_app text, p_user text, p_bytes bigint default 0, p_requests int default 0, p_verified boolean default true) returns jsonb
language sql as $$ select studio.studio_trends_device_lease_renew(p_loc, p_app, p_user, dt.gid(p_lease), p_bytes, p_requests, p_verified, dt.ops()) $$;

-- What no device-consent function may touch.
create function dt.untouched() returns text language sql as $$
  select md5(
    coalesce((select string_agg(concat_ws('|', id, location_id, app, name, token_hash, created_by, allowed_kinds, processing_enabled, desired_config, config_version), ';' order by id) from studio.studio_devices), '')
    || coalesce((select string_agg(x::text, ';' order by x."id") from public."SmsRelayDevice" x), '')
    || coalesce((select string_agg(concat_ws('|', x."id", x."deviceId", x."locationId", x.status), ';' order by x."id") from public."DeviceTunnelBinding" x), '')
    || (select count(*) from studio.studio_jobs)::text || (select count(*) from studio.studio_records)::text || (select count(*) from public."UserNotification")::text)
$$;
create table dt.baseline as select dt.untouched() as digest;
-- Heartbeats and tunnel pings for the devices that are meant to be online, so a slow run never makes a Mac look asleep.
create function dt.fresh() returns void language sql as $$
  update studio.studio_devices set seen_at = clock_timestamp() where location_id like 'dv-%' and token_hash <> repeat('0', 64);
  update public."DeviceTunnelBinding" set "lastSeenAt" = current_timestamp at time zone 'UTC' where status = 'online'
$$;

-- ---- A. Destination rules ---------------------------------------------------------------------------------------------------
select dt.fresh();
do $$ begin
  perform dt.eq('good suffixes', studio.studio_trends_device_destinations_ok(array['instagram.com','cdn.example-site.co.uk','tiktok.com'])::text, 'true');
  perform dt.eq('empty list', studio.studio_trends_device_destinations_ok('{}')::text, 'true');
  perform dt.eq('localhost', studio.studio_trends_device_destinations_ok(array['localhost'])::text, 'false');
  perform dt.eq('ipv4 literal', studio.studio_trends_device_destinations_ok(array['127.0.0.1'])::text, 'false');
  perform dt.eq('private ipv4', studio.studio_trends_device_destinations_ok(array['10.0.0.5'])::text, 'false');
  perform dt.eq('link-local ipv4', studio.studio_trends_device_destinations_ok(array['169.254.169.254'])::text, 'false');
  perform dt.eq('metadata name', studio.studio_trends_device_destinations_ok(array['metadata.google.internal'])::text, 'false');
  perform dt.eq('internal suffix', studio.studio_trends_device_destinations_ok(array['db.internal'])::text, 'false');
  perform dt.eq('local suffix', studio.studio_trends_device_destinations_ok(array['printer.local'])::text, 'false');
  perform dt.eq('wildcard', studio.studio_trends_device_destinations_ok(array['*.example.com'])::text, 'false');
  perform dt.eq('port', studio.studio_trends_device_destinations_ok(array['example.com:8080'])::text, 'false');
  perform dt.eq('path', studio.studio_trends_device_destinations_ok(array['example.com/x'])::text, 'false');
  perform dt.eq('uppercase', studio.studio_trends_device_destinations_ok(array['Example.com'])::text, 'false');
  perform dt.eq('null element', studio.studio_trends_device_destinations_ok(array['example.com', null])::text, 'false');
  perform dt.eq('too many', studio.studio_trends_device_destinations_ok((select array_agg('a' || n || '.example.com') from generate_series(1, 21) n))::text, 'false');
end $$;

-- ---- B. Creating grants -----------------------------------------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb; v_owner text := dt.mac(1);
begin
  r := dt.ok('create share', dt.grant('share', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', v_owner, 'local_browser_share', array['youtube'], '{}'));
  perform dt.eq('share version', r->'grant'->>'version', '1');
  perform dt.eq('share status', r->'grant'->>'status', 'active');
  perform dt.eq('share operation', r->'grant'->>'operation', 'local_browser_share');
  perform dt.eq('default expiry window', ((r->'grant'->>'expiresAt')::timestamptz > clock_timestamp() + interval '6 days 23 hours')::text, 'true');
  -- A repeat names the existing grant. One active grant per account, device, operation and connection.
  r := dt.denied('repeat grant', dt.grant('share2', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', v_owner, 'local_browser_share', array['youtube'], '{}'), 'grant_exists');
  perform dt.eq('repeat names grant', r->>'grantId', dt.gid('share')::text);
  perform dt.eq('one active row', (select count(*) from studio.studio_trends_device_grants where location_id='dv-est-a' and owner_clerk_user_id='dv_owner'
    and device_id = v_owner and operation='local_browser_share' and revoked_at is null)::text, '1');
  -- A different operation on the same device is a separate grant.
  perform dt.ok('create read', dt.grant('read', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', v_owner, 'local_browser_read', array['instagram','youtube'], '{}'));

  -- Malformed input raises 22023.
  perform dt.err('31 days', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','local_browser_read',array['youtube'],'{}', 31)$q$, dt.mac(5)), '22023');
  perform dt.err('past expiry', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','local_browser_read',array['youtube'],'{}', -1)$q$, dt.mac(5)), '22023');
  perform dt.err('local with destinations', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','local_browser_read',array['youtube'],array['youtube.com'])$q$, dt.mac(5)), '22023');
  perform dt.err('relay without destinations', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','device_relay',array['youtube'],'{}')$q$, dt.mac(5)), '22023');
  perform dt.err('private destination', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','device_relay',array['youtube'],array['127.0.0.1'])$q$, dt.mac(5)), '22023');
  perform dt.err('metadata destination', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','cloud_browser',array['youtube'],array['metadata.google.internal'])$q$, dt.mac(5)), '22023');
  perform dt.err('empty platforms', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','local_browser_read','{}','{}')$q$, dt.mac(5)), '22023');
  perform dt.err('unknown platform', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','local_browser_read',array['myspace'],'{}')$q$, dt.mac(5)), '22023');
  perform dt.err('unknown operation', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','proxy',array['youtube'],'{}')$q$, dt.mac(5)), '22023');
  perform dt.err('bytes over hard max', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','local_browser_read',array['youtube'],'{}', 7, 2147483648)$q$, dt.mac(5)), '22023');
  perform dt.err('seconds over hard max', format($q$select dt.grant('x','dv-est-a','estio','dv_owner','mac_companion','%s','local_browser_read',array['youtube'],'{}', 7, 1000, 7201)$q$, dt.mac(5)), '22023');

  -- Devices: unsupported, someone else's, another Location's.
  perform dt.denied('ios kind', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'ios', 'ios-dv-a-000001', 'device_relay', array['youtube'], array['youtube.com']), 'device_unsupported');
  perform dt.denied('iphone row as android', dt.grant('x', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'ios-dv-a-000001', 'device_relay', array['youtube'], array['youtube.com']), 'device_unsupported');
  perform dt.denied('android local browser', dt.grant('x', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0001', 'local_browser_read', array['youtube'], '{}'), 'device_unsupported');
  perform dt.denied('other location mac', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(3), 'local_browser_read', array['youtube'], '{}'), 'device_unsupported');
  perform dt.denied('other location android', dt.grant('x', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-b-0001', 'device_relay', array['youtube'], array['youtube.com']), 'device_unsupported');
  perform dt.denied('revoked android tunnel', dt.grant('x', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0003', 'device_relay', array['youtube'], array['youtube.com']), 'device_unsupported');
  perform dt.denied('unknown device id', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(999), 'local_browser_read', array['youtube'], '{}'), 'device_unsupported');
  perform dt.denied('not the pairing account', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(2), 'local_browser_read', array['youtube'], '{}'), 'device_not_owned');
  perform dt.denied('member on shared android', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'android_relay', 'android-dv-a-0001', 'device_relay', array['youtube'], array['youtube.com']), 'device_not_owned');
  perform dt.ok('admin on shared android', dt.grant('relay', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0001', 'device_relay', array['youtube'], array['youtube.com']));

  -- Principals: realm, membership, Trends switch.
  perform dt.denied('wrong realm', dt.grant('x', 'dv-est-a', 'substo', 'dv_owner', 'mac_companion', v_owner, 'local_browser_read', array['youtube'], '{}'), 'wrong_realm');
  perform dt.denied('dual user, other realm location', dt.grant('x', 'dv-sub-a', 'estio', 'dv_dual', 'mac_companion', dt.mac(4), 'local_browser_read', array['youtube'], '{}'), 'wrong_realm');
  perform dt.err('not a member', format($q$select dt.grant('x','dv-est-a','estio','dv_owner_b','mac_companion','%s','local_browser_read',array['youtube'],'{}')$q$, v_owner), '42501');
  perform dt.err('unknown user', format($q$select dt.grant('x','dv-est-a','estio','nobody','mac_companion','%s','local_browser_read',array['youtube'],'{}')$q$, v_owner), '42501');
  perform dt.denied('trends off', dt.grant('x', 'dv-off', 'estio', 'dv_owner', 'mac_companion', dt.mac(8), 'local_browser_read', array['youtube'], '{}'), 'trends_disabled');
  -- The same Clerk id is two people: in Substo it owns the Substo Mac, in Estio it cannot use it.
  perform dt.ok('dual in substo', dt.grant('dual_sub', 'dv-sub-a', 'substo', 'dv_dual', 'mac_companion', dt.mac(4), 'local_browser_share', array['tiktok'], '{}'));
  perform dt.denied('dual in estio cannot use the substo mac', dt.grant('x', 'dv-est-a', 'estio', 'dv_dual', 'mac_companion', dt.mac(4), 'local_browser_share', array['tiktok'], '{}'), 'device_unsupported');
  perform dt.ok('dual in estio own mac', dt.grant('dual_est', 'dv-est-a', 'estio', 'dv_dual', 'mac_companion', dt.mac(7), 'local_browser_share', array['tiktok'], '{}'));
end $$;

-- Connections: bound to the granting account's own connection and its version.
select dt.fresh();
do $$
declare r jsonb; v_owner text := dt.mac(1);
begin
  perform dt.denied('no connection row', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_read', array['youtube'], '{}', 7, 1000, 600, 10, 'google_youtube:estio:dv_owner'), 'connection_unavailable');
  insert into studio.platform_google_youtube_connections(app, clerk_user_id, client_id, refresh_cipher, granted_scopes)
    values ('estio', 'dv_owner', 'client-1', '{"ciphertext":"x","iv":"y","authTag":"z","keyId":"v1"}', array['https://www.googleapis.com/auth/youtube.readonly']);
  perform dt.denied('platform outside the connection', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_read', array['youtube','tiktok'], '{}', 7, 1000, 600, 10, 'google_youtube:estio:dv_owner'), 'connection_unavailable');
  perform dt.denied('someone else''s connection', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_read', array['youtube'], '{}', 7, 1000, 600, 10, 'google_youtube:estio:dv_admin'), 'connection_unavailable');
  perform dt.denied('other app connection id', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_read', array['youtube'], '{}', 7, 1000, 600, 10, 'google_youtube:substo:dv_owner'), 'connection_unavailable');
  perform dt.denied('malformed connection', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_read', array['youtube'], '{}', 7, 1000, 600, 10, 'nonsense'), 'connection_unavailable');
  perform dt.ok('own youtube connection', dt.grant('conn_yt', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_read', array['youtube'], '{}', 7, 1000, 600, 10, 'google_youtube:estio:dv_owner'));
  -- A connection-bound grant and a plain grant are separate slots for the same device and operation.
  perform dt.ok('plain grant beside it', dt.grant('plain_m5', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_read', array['youtube'], '{}'));
  insert into studio.platform_trends_connections(app, clerk_user_id, provider, client_id, access_cipher, product_access, account_types)
    values ('estio', 'dv_owner', 'tiktok', 'client-1', '{"ciphertext":"x","iv":"y","authTag":"z","keyId":"v1"}', array['display_api'], array['tiktok_user']);
  perform dt.ok('tiktok connection', dt.grant('conn_tt', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(9), 'local_browser_read', array['tiktok'], '{}', 7, 1000, 600, 10, 'tiktok:estio:dv_owner'));
  perform dt.ok('open before reconnect', dt.open('lease_tt', 'dv-est-a', 'estio', 'dv_owner', 'conn_tt', 'session-conn-tt-1', 'tiktok'));
  update studio.platform_trends_connections set version = gen_random_uuid() where app = 'estio' and clerk_user_id = 'dv_owner' and provider = 'tiktok';
  perform dt.denied('open after reconnect', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'conn_tt', 'session-conn-tt-2', 'tiktok'), 'connection_unavailable');
  r := dt.denied('renew after reconnect', dt.renew('lease_tt', 'dv-est-a', 'estio', 'dv_owner'), 'connection_unavailable');
  perform dt.eq('reconnect stops the lease', dt.lstate('lease_tt'), 'connection_changed');
end $$;

-- ---- C. Opening leases ------------------------------------------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb;
begin
  r := dt.ok('open youtube', dt.open('l1', 'dv-est-a', 'estio', 'dv_owner', 'read', 'session-0001', 'youtube'));
  perform dt.eq('not reused', r->>'reused', 'false');
  perform dt.eq('ttl default', r->'lease'->>'ttlSeconds', '600');
  perform dt.eq('expiry about ten minutes', ((r->'lease'->>'expiresAt')::timestamptz between clock_timestamp() + interval '9 minutes' and clock_timestamp() + interval '10 minutes')::text, 'true');
  perform dt.eq('limits copied from grant', r->'lease'->'limits'->>'bytes', '1048576');
  perform dt.eq('grant version bound', r->'lease'->>'grantVersion', '1');
  -- The same session on the same grant is the same lease.
  r := dt.ok('reopen', dt.open('l1_again', 'dv-est-a', 'estio', 'dv_owner', 'read', 'session-0001', 'youtube'));
  perform dt.eq('reused', r->>'reused', 'true');
  perform dt.eq('same lease', r->'lease'->>'id', dt.gid('l1')::text);
  perform dt.denied('session on another grant', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-0001', 'youtube'), 'session_in_use');
  perform dt.denied('platform not granted', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'read', 'session-0002', 'tiktok'), 'platform_not_granted');
  r := dt.denied('stale version', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'read', 'session-0002', 'youtube', true, 99), 'version_stale');
  perform dt.eq('stale names current version', r->>'version', '1');
  perform dt.denied('another user', dt.open('x', 'dv-est-a', 'estio', 'dv_owner2', 'read', 'session-0002', 'youtube'), 'not_owner');
  perform dt.denied('a manager is not the owner', dt.open('x', 'dv-est-a', 'estio', 'dv_admin', 'read', 'session-0002', 'youtube'), 'not_owner');
  perform dt.err('not a member', $q$select dt.open('x', 'dv-est-a', 'estio', 'dv_owner_b', 'read', 'session-0002', 'youtube')$q$, '42501');
  perform dt.denied('wrong realm', dt.open('x', 'dv-est-a', 'substo', 'dv_owner', 'read', 'session-0002', 'youtube'), 'wrong_realm');
  -- The same grant id is invisible from another Location or app.
  perform dt.denied('grant of another location', studio.studio_trends_device_lease_open('dv-est-b', 'estio', 'dv_owner_b', dt.gid('read'), 1, 'session-0002', 'youtube', null, true, dt.ops()), 'grant_not_found');
  perform dt.denied('grant of another app', studio.studio_trends_device_lease_open('dv-sub-a', 'substo', 'dv_dual', dt.gid('read'), 1, 'session-0002', 'youtube', null, true, dt.ops()), 'grant_not_found');
  -- The same session id may exist in two Locations and two apps.
  perform dt.ok('same session in substo', dt.open('l_sub', 'dv-sub-a', 'substo', 'dv_dual', 'dual_sub', 'session-0001', 'tiktok'));
  perform dt.ok('same session id in the same location, another app grant', dt.open('l_dual_est', 'dv-est-a', 'estio', 'dv_dual', 'dual_est', 'session-9001', 'tiktok'));
  perform dt.err('bad session id', $q$select dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'read', 'short', 'youtube')$q$, '22023');
  perform dt.err('bad ttl', format($q$select studio.studio_trends_device_lease_open('dv-est-a','estio','dv_owner','%s',1,'session-0003','youtube',1801,true,dt.ops())$q$, dt.gid('read')), '22023');
  perform dt.err('short ttl', format($q$select studio.studio_trends_device_lease_open('dv-est-a','estio','dv_owner','%s',1,'session-0003','youtube',59,true,dt.ops())$q$, dt.gid('read')), '22023');
  -- At most three active leases per grant.
  perform dt.ok('second', dt.open('l2', 'dv-est-a', 'estio', 'dv_owner', 'read', 'session-0002', 'youtube'));
  perform dt.ok('third', dt.open('l3', 'dv-est-a', 'estio', 'dv_owner', 'read', 'session-0003', 'instagram'));
  perform dt.denied('fourth', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'read', 'session-0004', 'youtube'), 'limit_reached');
  perform dt.ok('stop second', studio.studio_trends_device_lease_stop('dv-est-a', 'estio', 'dv_owner', dt.gid('l2'), 0, 0, null));
  perform dt.ok('stop third', studio.studio_trends_device_lease_stop('dv-est-a', 'estio', 'dv_owner', dt.gid('l3'), 0, 0, null));
  perform dt.eq('a lease may be at most 30 minutes', (select max(ttl_seconds) from studio.studio_trends_device_leases)::text, '600');
end $$;

-- Remote routes refuse while remote execution is unverified.
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.denied('relay unverified', dt.open('x', 'dv-est-a', 'estio', 'dv_admin', 'relay', 'session-relay-1', 'youtube', false), 'remote_execution_unverified');
  perform dt.ok('cloud grant', dt.grant('cloud', 'dv-est-a', 'estio', 'dv_admin', 'mac_companion', dt.mac(13), 'cloud_browser', array['instagram'], array['instagram.com']));
  perform dt.denied('cloud unverified', dt.open('x', 'dv-est-a', 'estio', 'dv_admin', 'cloud', 'session-cloud-1', 'instagram', false), 'remote_execution_unverified');
  perform dt.eq('nothing opened', (select count(*) from studio.studio_trends_device_leases where session_id in ('session-relay-1', 'session-cloud-1'))::text, '0');
  -- Local operations do not need the remote switch.
  perform dt.ok('local needs no remote switch', dt.open('l_share', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-share-1', 'youtube', false));
  r := dt.ok('relay verified', dt.open('l_relay', 'dv-est-a', 'estio', 'dv_admin', 'relay', 'session-relay-1', 'youtube', true));
  perform dt.eq('android relay lease', r->'lease'->>'deviceKind', 'android_relay');
  perform dt.ok('cloud verified', dt.open('l_cloud', 'dv-est-a', 'estio', 'dv_admin', 'cloud', 'session-cloud-1', 'instagram', true));
  -- Renewal re-checks the remote switch and stops the lease when it is off.
  perform dt.denied('relay renew unverified', dt.renew('l_relay', 'dv-est-a', 'estio', 'dv_admin', 0, 0, false), 'remote_execution_unverified');
  perform dt.eq('relay lease stopped', dt.lstate('l_relay'), 'remote_unverified');
  perform dt.denied('stopped lease', dt.renew('l_relay', 'dv-est-a', 'estio', 'dv_admin', 0, 0, true), 'lease_stopped');
end $$;

-- The server's switches arrive as the list of operations it allows now. Open refuses the rest; renewal stops the lease.
select dt.fresh();
do $$
declare r jsonb; v_lease uuid;
begin
  perform dt.denied('operation switched off, open', studio.studio_trends_device_lease_open('dv-est-a', 'estio', 'dv_owner', dt.gid('read'), dt.gver('read'),
    'session-sw-00001', 'youtube', null, true, array['local_browser_share']), 'operation_disabled');
  perform dt.denied('no list refuses everything', studio.studio_trends_device_lease_open('dv-est-a', 'estio', 'dv_owner', dt.gid('read'), dt.gver('read'),
    'session-sw-00001', 'youtube', null, true, null), 'operation_disabled');
  perform dt.denied('empty list refuses everything', studio.studio_trends_device_lease_open('dv-est-a', 'estio', 'dv_owner', dt.gid('read'), dt.gver('read'),
    'session-sw-00001', 'youtube', null, true, '{}'), 'operation_disabled');
  r := dt.ok('open while on', studio.studio_trends_device_lease_open('dv-est-a', 'estio', 'dv_owner', dt.gid('share'), dt.gver('share'),
    'session-sw-00002', 'youtube', null, true, array['local_browser_share']));
  v_lease := (r->'lease'->>'id')::uuid;
  perform dt.denied('operation switched off, renew', studio.studio_trends_device_lease_renew('dv-est-a', 'estio', 'dv_owner', v_lease, 0, 0, true, array['local_browser_read']), 'operation_disabled');
  perform dt.eq('renew stopped the lease', (select stop_reason from studio.studio_trends_device_leases where id = v_lease), 'devices_disabled');
  perform dt.denied('no list stops the device path too', studio.studio_trends_device_lease_renew_by_device(repeat('1', 64), 'estio', v_lease, 0, 0, true, null), 'lease_stopped');
end $$;

-- Offline and unsupported devices.
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.ok('offline android grant', dt.grant('relay_off', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0002', 'device_relay', array['youtube'], array['youtube.com']));
  r := dt.denied('offline android', dt.open('x', 'dv-est-a', 'estio', 'dv_admin', 'relay_off', 'session-off-1', 'youtube'), 'device_offline');
  perform dt.eq('why offline', r->>'why', 'tunnel_offline');
  perform dt.ok('unbound android grant', dt.grant('relay_unbound', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0004', 'device_relay', array['youtube'], array['youtube.com']));
  r := dt.denied('unbound android', dt.open('x', 'dv-est-a', 'estio', 'dv_admin', 'relay_unbound', 'session-off-2', 'youtube'), 'device_offline');
  perform dt.eq('why unbound', r->>'why', 'no_tunnel');
  update studio.studio_devices set seen_at = clock_timestamp() - interval '2 minutes' where id = dt.mac(6)::uuid;
  perform dt.ok('removed-member mac grant', dt.grant('rm_grant', 'dv-est-a', 'estio', 'dv_removed', 'mac_companion', dt.mac(6), 'local_browser_read', array['youtube'], '{}'));
  r := dt.denied('stale heartbeat', dt.open('x', 'dv-est-a', 'estio', 'dv_removed', 'rm_grant', 'session-off-3', 'youtube'), 'device_offline');
  perform dt.eq('why stale', r->>'why', 'no_heartbeat');
  update studio.studio_devices set seen_at = clock_timestamp(), paused = true where id = dt.mac(6)::uuid;
  r := dt.denied('paused mac', dt.open('x', 'dv-est-a', 'estio', 'dv_removed', 'rm_grant', 'session-off-3', 'youtube'), 'device_offline');
  perform dt.eq('why paused', r->>'why', 'paused');
  update studio.studio_devices set paused = false, report = (select report || '{"draining": true}'::jsonb from studio.studio_devices where id = dt.mac(6)::uuid) where id = dt.mac(6)::uuid;
  r := dt.denied('draining mac', dt.open('x', 'dv-est-a', 'estio', 'dv_removed', 'rm_grant', 'session-off-3', 'youtube'), 'device_offline');
  perform dt.eq('why draining', r->>'why', 'draining');
  update studio.studio_devices set report = report - 'draining' where id = dt.mac(6)::uuid;
end $$;

-- ---- D. Renewal -------------------------------------------------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb; v_expiry timestamptz;
begin
  select expires_at into v_expiry from studio.studio_trends_device_leases where id = dt.gid('l1');
  perform pg_sleep(1.1);
  r := dt.ok('renew', dt.renew('l1', 'dv-est-a', 'estio', 'dv_owner', 1000, 5));
  perform dt.eq('bytes counted', r->'lease'->'usage'->>'bytes', '1000');
  perform dt.eq('requests counted', r->'lease'->'usage'->>'requests', '5');
  perform dt.eq('server measured seconds', (((r->'lease'->'usage'->>'seconds')::int) >= 1)::text, 'true');
  perform dt.eq('renew count', r->'lease'->>'renewCount', '1');
  perform dt.eq('expiry extended', ((r->'lease'->>'expiresAt')::timestamptz > v_expiry)::text, 'true');
  perform dt.err('negative bytes', $q$select dt.renew('l1', 'dv-est-a', 'estio', 'dv_owner', -1, 0)$q$, '22023');
  perform dt.denied('another user renews', dt.renew('l1', 'dv-est-a', 'estio', 'dv_owner2'), 'not_owner');
  perform dt.denied('a manager cannot use it', dt.renew('l1', 'dv-est-a', 'estio', 'dv_admin'), 'not_owner');
  perform dt.denied('wrong realm', dt.renew('l1', 'dv-est-a', 'substo', 'dv_owner'), 'wrong_realm');
  perform dt.denied('another location', studio.studio_trends_device_lease_renew('dv-est-b', 'estio', 'dv_owner_b', dt.gid('l1'), 0, 0, true, dt.ops()), 'lease_not_found');
  perform dt.denied('another app', studio.studio_trends_device_lease_renew('dv-sub-a', 'substo', 'dv_dual', dt.gid('l1'), 0, 0, true, dt.ops()), 'lease_not_found');
  perform dt.denied('unknown lease', studio.studio_trends_device_lease_renew('dv-est-a', 'estio', 'dv_owner', gen_random_uuid(), 0, 0, true, dt.ops()), 'lease_not_found');
end $$;

-- Limits: requests, bytes and seconds. The counters never exceed the limit; the lease stops.
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.ok('small request grant', dt.grant('g_req', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(9), 'local_browser_share', array['youtube'], '{}', 7, 1000000, 600, 10));
  perform dt.ok('open', dt.open('l_req', 'dv-est-a', 'estio', 'dv_owner', 'g_req', 'session-req-001', 'youtube'));
  perform dt.ok('within', dt.renew('l_req', 'dv-est-a', 'estio', 'dv_owner', 0, 10));
  r := dt.denied('one over', dt.renew('l_req', 'dv-est-a', 'estio', 'dv_owner', 0, 1), 'limit_reached');
  perform dt.eq('requests clamped', r->'lease'->'usage'->>'requests', '10');
  perform dt.eq('stopped for limit', dt.lstate('l_req'), 'limit_reached');
  perform dt.denied('after the stop', dt.renew('l_req', 'dv-est-a', 'estio', 'dv_owner'), 'lease_stopped');
  perform dt.ok('bytes grant', dt.grant('g_bytes', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_share', array['youtube'], '{}', 7, 500, 600, 100));
  perform dt.ok('open bytes', dt.open('l_bytes', 'dv-est-a', 'estio', 'dv_owner', 'g_bytes', 'session-bytes-01', 'youtube'));
  r := dt.denied('bytes over', dt.renew('l_bytes', 'dv-est-a', 'estio', 'dv_owner', 501, 0), 'limit_reached');
  perform dt.eq('bytes clamped', r->'lease'->'usage'->>'bytes', '500');
  -- Seconds are the server's clock: a renewal one window late spends the whole window.
  perform dt.ok('seconds grant', dt.grant('g_secs', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(10), 'local_browser_share', array['tiktok'], '{}', 7, 1000, 60, 100));
  perform dt.ok('open secs', dt.open('l_secs', 'dv-est-a', 'estio', 'dv_owner', 'g_secs', 'session-secs-01', 'tiktok'));
  update studio.studio_trends_device_leases set last_renewed_at = clock_timestamp() - interval '61 seconds' where id = dt.gid('l_secs');
  r := dt.denied('seconds exhausted', dt.renew('l_secs', 'dv-est-a', 'estio', 'dv_owner'), 'limit_reached');
  perform dt.eq('seconds clamped', r->'lease'->'usage'->>'seconds', '60');
end $$;

-- Expiry of the lease and of the grant.
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.ok('open to expire', dt.open('l_exp', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-exp-001', 'youtube'));
  update studio.studio_trends_device_leases set expires_at = clock_timestamp() - interval '1 second', opened_at = clock_timestamp() - interval '2 seconds' where id = dt.gid('l_exp');
  perform dt.denied('lease expired', dt.renew('l_exp', 'dv-est-a', 'estio', 'dv_owner'), 'lease_expired');
  perform dt.eq('stopped as expired', dt.lstate('l_exp'), 'expired');
  perform dt.ok('open to outlive grant', dt.open('l_gexp', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-exp-002', 'youtube'));
  update studio.studio_trends_device_grants set expires_at = clock_timestamp() - interval '1 second', created_at = clock_timestamp() - interval '2 days' where id = dt.gid('share');
  perform dt.denied('grant expired on renew', dt.renew('l_gexp', 'dv-est-a', 'estio', 'dv_owner'), 'grant_expired');
  perform dt.eq('stopped for the grant', dt.lstate('l_gexp'), 'grant_expired');
  perform dt.denied('grant expired on open', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-exp-003', 'youtube'), 'grant_expired');
  -- An expired grant frees its slot and is marked expired.
  r := dt.ok('new grant after expiry', dt.grant('share', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(1), 'local_browser_share', array['youtube'], '{}'));
  perform dt.eq('old grant marked expired', (select revoke_reason from studio.studio_trends_device_grants where owner_clerk_user_id = 'dv_owner' and device_id = dt.mac(1)
    and operation = 'local_browser_share' and expires_at < clock_timestamp()), 'expired');
end $$;

-- Version: an update stops every lease of the old version and makes the old version stale.
select dt.fresh();
do $$
declare r jsonb; v_old bigint;
begin
  perform dt.ok('lease to change', dt.open('l_chg', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-chg-001', 'youtube'));
  v_old := dt.gver('share');
  perform dt.denied('update by another user', studio.studio_trends_device_grant_update('dv-est-a', 'estio', 'dv_owner2', dt.gid('share'), v_old, array['youtube'], '{}', clock_timestamp() + interval '3 days'), 'not_owner');
  perform dt.denied('update by a manager', studio.studio_trends_device_grant_update('dv-est-a', 'estio', 'dv_admin', dt.gid('share'), v_old, array['youtube'], '{}', clock_timestamp() + interval '3 days'), 'not_owner');
  perform dt.denied('update stale', studio.studio_trends_device_grant_update('dv-est-a', 'estio', 'dv_owner', dt.gid('share'), v_old + 5, array['youtube'], '{}', clock_timestamp() + interval '3 days'), 'version_stale');
  perform dt.err('update 31 days', format($q$select studio.studio_trends_device_grant_update('dv-est-a','estio','dv_owner','%s',%s,array['youtube'],'{}',clock_timestamp()+interval '31 days')$q$, dt.gid('share'), v_old), '22023');
  r := dt.ok('update', studio.studio_trends_device_grant_update('dv-est-a', 'estio', 'dv_owner', dt.gid('share'), v_old, array['youtube','tiktok'], '{}', clock_timestamp() + interval '3 days'));
  perform dt.eq('version bumped', r->'grant'->>'version', (v_old + 1)::text);
  perform dt.eq('lease stopped by the change', dt.lstate('l_chg'), 'grant_changed');
  perform dt.denied('renew after change', dt.renew('l_chg', 'dv-est-a', 'estio', 'dv_owner'), 'lease_stopped');
  perform dt.denied('old version open', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-chg-002', 'youtube', true, v_old), 'version_stale');
  perform dt.ok('new version open', dt.open('l_chg2', 'dv-est-a', 'estio', 'dv_owner', 'share', 'session-chg-002', 'tiktok'));
end $$;

-- Membership and the Trends switch are re-checked on every renewal.
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.ok('open as member', dt.open('l_rm', 'dv-est-a', 'estio', 'dv_removed', 'rm_grant', 'session-rm-0001', 'youtube'));
  perform dt.ok('renew as member', dt.renew('l_rm', 'dv-est-a', 'estio', 'dv_removed'));
  delete from public."UserLocationRole" m using public."User" u where m."userId" = u.id and u."clerkId" = 'dv_removed' and m."locationId" = 'dv-est-a';
  perform dt.denied('removed member renews', dt.renew('l_rm', 'dv-est-a', 'estio', 'dv_removed'), 'not_member');
  perform dt.eq('lease stopped for membership', dt.lstate('l_rm'), 'membership_removed');
  perform dt.err('removed member opens', $q$select dt.open('x', 'dv-est-a', 'estio', 'dv_removed', 'rm_grant', 'session-rm-0002', 'youtube')$q$, '42501');
  perform dt.err('removed member creates', format($q$select dt.grant('x','dv-est-a','estio','dv_removed','mac_companion','%s','local_browser_share',array['youtube'],'{}')$q$, dt.mac(6)), '42501');
  -- A manager can still revoke the removed member's grant.
  r := dt.ok('manager revokes removed member grant', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_admin', dt.gid('rm_grant'), null));
  perform dt.eq('manager reason', r->'grant'->>'revokeReason', 'manager_revoked');

  perform dt.ok('est-b grant', dt.grant('b_grant', 'dv-est-b', 'estio', 'dv_owner_b', 'mac_companion', dt.mac(3), 'local_browser_share', array['youtube'], '{}'));
  perform dt.ok('est-b lease', dt.open('l_b', 'dv-est-b', 'estio', 'dv_owner_b', 'b_grant', 'session-b-00001', 'youtube'));
  perform studio.studio_trends_set_enabled('dv-est-b', 'estio', 'dv_admin_b', false, 1);
  perform dt.denied('trends off, open', dt.open('x', 'dv-est-b', 'estio', 'dv_owner_b', 'b_grant', 'session-b-00002', 'youtube'), 'trends_disabled');
  perform dt.denied('trends off, create', dt.grant('x', 'dv-est-b', 'estio', 'dv_owner_b', 'mac_companion', dt.mac(3), 'local_browser_read', array['youtube'], '{}'), 'trends_disabled');
  perform dt.denied('trends off, renew', dt.renew('l_b', 'dv-est-b', 'estio', 'dv_owner_b'), 'trends_disabled');
  perform dt.eq('lease stopped for the switch', dt.lstate('l_b'), 'trends_disabled');
  -- A stop and a revoke never need the switch.
  perform dt.ok('revoke while off', studio.studio_trends_device_grant_revoke('dv-est-b', 'estio', 'dv_owner_b', dt.gid('b_grant'), null));
  perform dt.ok('list while off', studio.studio_trends_device_grants_list('dv-est-b', 'estio', 'dv_owner_b', 'mine'));
  perform studio.studio_trends_set_enabled('dv-est-b', 'estio', 'dv_admin_b', true, 2);
end $$;

-- A device that goes offline mid-lease stops the lease.
select dt.fresh();
do $$
begin
  perform dt.ok('grant m9', dt.grant('g_m9', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(9), 'local_browser_read', array['youtube'], '{}'));
  perform dt.ok('open m9', dt.open('l_m9', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-m9-0001', 'youtube'));
  update studio.studio_devices set seen_at = clock_timestamp() - interval '5 minutes' where id = dt.mac(9)::uuid;
  perform dt.denied('device went offline', dt.renew('l_m9', 'dv-est-a', 'estio', 'dv_owner'), 'device_offline');
  perform dt.eq('stopped for the device', dt.lstate('l_m9'), 'device_offline');
  update studio.studio_devices set seen_at = clock_timestamp() where id = dt.mac(9)::uuid;
end $$;

-- ---- E. The paired Mac renews and stops with its own token ------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb; v_lease uuid;
begin
  perform dt.ok('open for device path', dt.open('l_dev', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-dev-0001', 'youtube'));
  v_lease := dt.gid('l_dev');
  r := dt.ok('device renew', studio.studio_trends_device_lease_renew_by_device(repeat('9', 64), 'estio', v_lease, 100, 1, true, dt.ops()));
  perform dt.eq('device renew counts', r->'lease'->'usage'->>'bytes', '100');
  perform dt.err('wrong token', format($q$select studio.studio_trends_device_lease_renew_by_device(repeat('0', 64), 'estio', '%s', 0, 0, true, dt.ops())$q$, v_lease), '42501');
  perform dt.err('wrong app', format($q$select studio.studio_trends_device_lease_renew_by_device(repeat('9', 64), 'substo', '%s', 0, 0, true, dt.ops())$q$, v_lease), '42501');
  perform dt.err('malformed token', format($q$select studio.studio_trends_device_lease_renew_by_device('abc', 'estio', '%s', 0, 0, true, dt.ops())$q$, v_lease), '22023');
  perform dt.denied('another mac token', studio.studio_trends_device_lease_renew_by_device(repeat('1', 64), 'estio', v_lease, 0, 0, true, dt.ops()), 'lease_not_found');
  perform dt.denied('a mac token cannot renew an android lease', studio.studio_trends_device_lease_renew_by_device(repeat('9', 64), 'estio', dt.gid('l_relay'), 0, 0, true, dt.ops()), 'lease_not_found');
  perform dt.denied('another location mac', studio.studio_trends_device_lease_renew_by_device(repeat('3', 64), 'estio', v_lease, 0, 0, true, dt.ops()), 'lease_not_found');
  -- The device re-checks the owner and the device owner through the same core.
  update studio.studio_devices set created_by = 'dv_owner2' where id = dt.mac(9)::uuid;
  perform dt.denied('device paired by someone else', studio.studio_trends_device_lease_renew_by_device(repeat('9', 64), 'estio', v_lease, 0, 0, true, dt.ops()), 'device_not_owned');
  perform dt.eq('stopped', dt.lstate('l_dev'), 'device_disconnected');
  update studio.studio_devices set created_by = 'dv_owner' where id = dt.mac(9)::uuid;
  perform dt.ok('open again', dt.open('l_dev2', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-dev-0002', 'youtube'));
  perform dt.err('stop wrong token', format($q$select studio.studio_trends_device_lease_stop_by_device(repeat('0', 64), 'estio', '%s')$q$, dt.gid('l_dev2')), '42501');
  perform dt.denied('stop another device lease', studio.studio_trends_device_lease_stop_by_device(repeat('1', 64), 'estio', dt.gid('l_dev2')), 'lease_not_found');
  r := dt.ok('device stop', studio.studio_trends_device_lease_stop_by_device(repeat('9', 64), 'estio', dt.gid('l_dev2')));
  perform dt.eq('device stop changed', r->>'changed', 'true');
  perform dt.eq('device stop reason', dt.lstate('l_dev2'), 'user_stop');
  r := dt.ok('device stop again', studio.studio_trends_device_lease_stop_by_device(repeat('9', 64), 'estio', dt.gid('l_dev2')));
  perform dt.eq('repeat is a no-op', r->>'changed', 'false');
end $$;

-- ---- F. Stop and revoke -----------------------------------------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.ok('o2 grant', dt.grant('g_o2', 'dv-est-a', 'estio', 'dv_admin', 'mac_companion', dt.mac(2), 'local_browser_read', array['youtube'], '{}'));
  perform dt.ok('o2 lease a', dt.open('l_s1', 'dv-est-a', 'estio', 'dv_admin', 'g_o2', 'session-stop-001', 'youtube'));
  perform dt.ok('o2 lease b', dt.open('l_s2', 'dv-est-a', 'estio', 'dv_admin', 'g_o2', 'session-stop-002', 'youtube'));
  perform dt.denied('stop by another member', studio.studio_trends_device_lease_stop('dv-est-a', 'estio', 'dv_other', dt.gid('l_s1'), 0, 0, null), 'not_owner');
  perform dt.err('stop by a non-member', format($q$select studio.studio_trends_device_lease_stop('dv-est-a','estio','dv_owner_b','%s',0,0,null)$q$, dt.gid('l_s1')), '42501');
  r := dt.ok('owner stops with usage', studio.studio_trends_device_lease_stop('dv-est-a', 'estio', 'dv_admin', dt.gid('l_s1'), 40, 2, 'session_ended'));
  perform dt.eq('stop reason', dt.lstate('l_s1'), 'session_ended');
  perform dt.eq('final usage', r->'lease'->'usage'->>'bytes', '40');
  r := dt.ok('stop again', studio.studio_trends_device_lease_stop('dv-est-a', 'estio', 'dv_admin', dt.gid('l_s1'), 0, 0, null));
  perform dt.eq('idempotent', r->>'changed', 'false');
  perform dt.err('bad stop reason', format($q$select studio.studio_trends_device_lease_stop('dv-est-a','estio','dv_admin','%s',0,0,'grant_revoked')$q$, dt.gid('l_s2')), '22023');
  perform dt.denied('wrong realm', studio.studio_trends_device_lease_stop('dv-est-a', 'substo', 'dv_admin', dt.gid('l_s2'), 0, 0, null), 'wrong_realm');
  -- A Location manager stops someone else's lease.
  perform dt.ok('owner lease for manager stop', dt.open('l_s3', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-stop-003', 'youtube'));
  perform dt.ok('manager stop', studio.studio_trends_device_lease_stop('dv-est-a', 'estio', 'dv_admin', dt.gid('l_s3'), 0, 0, null));
  perform dt.eq('manager reason', dt.lstate('l_s3'), 'manager_stop');
end $$;

-- The visible stop.
select dt.fresh();
do $$
declare r jsonb;
begin
  perform studio.studio_trends_device_stop_all('dv-est-a', 'estio', 'dv_owner', null, null);
  perform dt.ok('v1', dt.open('l_v1', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-vis-0001', 'youtube'));
  perform dt.ok('v2', dt.open('l_v2', 'dv-est-a', 'estio', 'dv_owner', 'g_bytes', 'session-vis-0002', 'youtube'));
  perform dt.ok('v3 other user', dt.open('l_v3', 'dv-est-a', 'estio', 'dv_admin', 'g_o2', 'session-vis-0003', 'youtube'));
  perform dt.ok('v4 other location', dt.open('l_v4', 'dv-sub-a', 'substo', 'dv_dual', 'dual_sub', 'session-vis-0004', 'tiktok'));
  -- A member stopping a device they do not own, or a device with no leases of theirs, stops nothing of anyone else's.
  r := dt.ok('member stop on a manager device', studio.studio_trends_device_stop_all('dv-est-a', 'estio', 'dv_other', 'mac_companion', dt.mac(2)));
  perform dt.eq('nothing of theirs', r->>'stoppedLeases', '0');
  perform dt.eq('v3 still active', dt.lstate('l_v3'), 'active');
  -- Stop everything of mine in this Location.
  r := dt.ok('stop all mine', studio.studio_trends_device_stop_all('dv-est-a', 'estio', 'dv_owner', null, null));
  perform dt.eq('mine stopped', r->>'stoppedLeases', '2');
  perform dt.eq('v1 stopped', dt.lstate('l_v1'), 'user_stop');
  perform dt.eq('v2 stopped', dt.lstate('l_v2'), 'user_stop');
  perform dt.eq('v3 untouched', dt.lstate('l_v3'), 'active');
  perform dt.eq('other location untouched', dt.lstate('l_v4'), 'active');
  perform dt.eq('grants stay active', (select count(*) from studio.studio_trends_device_grants where id in (dt.gid('g_m9'), dt.gid('g_bytes')) and revoked_at is null)::text, '2');
  -- A manager stops everything on one device.
  perform dt.ok('v5', dt.open('l_v5', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-vis-0005', 'youtube'));
  r := dt.ok('manager stops a device', studio.studio_trends_device_stop_all('dv-est-a', 'estio', 'dv_admin', 'mac_companion', dt.mac(9)));
  perform dt.eq('one lease', r->>'stoppedLeases', '1');
  perform dt.eq('manager reason', dt.lstate('l_v5'), 'manager_stop');
  perform dt.err('half a device', $q$select studio.studio_trends_device_stop_all('dv-est-a', 'estio', 'dv_admin', 'mac_companion', null)$q$, '22023');
  perform dt.err('bad kind', $q$select studio.studio_trends_device_stop_all('dv-est-a', 'estio', 'dv_admin', 'ios', 'x')$q$, '22023');
end $$;

-- Revoking a grant.
select dt.fresh();
do $$
declare r jsonb; v bigint;
begin
  perform dt.ok('open before revoke', dt.open('l_rv', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-rev-0001', 'youtube'));
  perform dt.denied('revoke by another member', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_other', dt.gid('g_m9'), null), 'not_owner');
  perform dt.denied('revoke from another location', studio.studio_trends_device_grant_revoke('dv-est-b', 'estio', 'dv_admin_b', dt.gid('g_m9'), null), 'grant_not_found');
  perform dt.denied('revoke from another app', studio.studio_trends_device_grant_revoke('dv-sub-a', 'substo', 'dv_sub_admin', dt.gid('g_m9'), null), 'grant_not_found');
  perform dt.err('revoke by a non-member', format($q$select studio.studio_trends_device_grant_revoke('dv-est-a','estio','dv_owner_b','%s',null)$q$, dt.gid('g_m9')), '42501');
  v := dt.gver('g_m9');
  perform dt.denied('revoke stale', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_owner', dt.gid('g_m9'), v + 3), 'version_stale');
  r := dt.ok('owner revokes', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_owner', dt.gid('g_m9'), v));
  perform dt.eq('owner reason', r->'grant'->>'revokeReason', 'owner_revoked');
  perform dt.eq('stopped in the same call', r->>'stoppedLeases', '1');
  perform dt.eq('lease reason', dt.lstate('l_rv'), 'grant_revoked');
  perform dt.denied('open after revoke', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'g_m9', 'session-rev-0002', 'youtube', true, v + 1), 'grant_revoked');
  r := dt.ok('revoke again', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_owner', dt.gid('g_m9'), null));
  perform dt.eq('no-op', r->>'changed', 'false');
  -- The slot is free again.
  perform dt.ok('grant again', dt.grant('g_m9', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(9), 'local_browser_read', array['youtube'], '{}'));
end $$;

-- ---- G. Device revoke, pause and Android disconnect ------------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb; v_before text;
begin
  perform dt.ok('m5 lease', dt.open('l_m5', 'dv-est-a', 'estio', 'dv_owner', 'g_bytes', 'session-m5-0001', 'youtube'));
  perform dt.ok('m5 read lease', dt.open('l_m5b', 'dv-est-a', 'estio', 'dv_owner', 'plain_m5', 'session-m5-0002', 'youtube'));
  -- A pause stops leases and keeps the grant.
  update studio.studio_devices set paused = true where id = dt.mac(5)::uuid;
  perform dt.eq('pause stops lease', dt.lstate('l_m5'), 'device_paused');
  perform dt.eq('pause keeps grant', (select (revoked_at is null)::text from studio.studio_trends_device_grants where id = dt.gid('g_bytes')), 'true');
  update studio.studio_devices set paused = false where id = dt.mac(5)::uuid;
  perform dt.ok('after the pause', dt.open('l_m5c', 'dv-est-a', 'estio', 'dv_owner', 'g_bytes', 'session-m5-0003', 'youtube'));
  v_before := (select md5(string_agg(concat_ws('|', id, name, token_hash, created_by, allowed_kinds, processing_enabled, desired_config), ';' order by id)) from studio.studio_devices where id <> dt.mac(5)::uuid);
  -- The existing device revoke ends every Trends grant and lease of that Mac in the same transaction.
  update studio.studio_devices set revoked_at = clock_timestamp() where id = dt.mac(5)::uuid;
  perform dt.eq('revoke stops lease', dt.lstate('l_m5c'), 'device_revoked');
  perform dt.eq('revoke stops read lease', dt.lstate('l_m5b'), 'device_paused');
  perform dt.eq('revoke revokes the grants', (select count(*) from studio.studio_trends_device_grants where device_id = dt.mac(5) and revoked_at is null)::text, '0');
  perform dt.eq('revoke reason', (select revoke_reason from studio.studio_trends_device_grants where id = dt.gid('g_bytes')), 'device_revoked');
  perform dt.eq('other devices untouched', (select md5(string_agg(concat_ws('|', id, name, token_hash, created_by, allowed_kinds, processing_enabled, desired_config), ';' order by id)) from studio.studio_devices where id <> dt.mac(5)::uuid), v_before);
  perform dt.denied('create on a revoked mac', dt.grant('x', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(5), 'local_browser_share', array['youtube'], '{}'), 'device_unsupported');
  perform dt.denied('open on a revoked mac', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'g_bytes', 'session-m5-0004', 'youtube', true, dt.gver('g_bytes')), 'grant_revoked');
  -- Android disconnect (called by trusted server code when the tunnel is revoked).
  r := dt.ok('android disconnect', studio.studio_trends_device_disconnect('dv-est-a', 'estio', 'android_relay', 'android-dv-a-0001', 'device_disconnected', true));
  perform dt.eq('a Mac lease is not an Android lease', dt.lstate('l_cloud'), 'active');
  perform dt.eq('android relay grant revoked', (select revoke_reason from studio.studio_trends_device_grants where id = dt.gid('relay')), 'device_disconnected');
  perform dt.eq('android relay lease stopped', dt.lstate('l_relay'), 'remote_unverified');
  perform dt.err('bad disconnect reason', $q$select studio.studio_trends_device_disconnect('dv-est-a','estio','android_relay','android-dv-a-0001','whatever',true)$q$, '22023');
  perform dt.err('bad disconnect kind', $q$select studio.studio_trends_device_disconnect('dv-est-a','estio','ios','x','device_revoked',true)$q$, '22023');
end $$;

-- ---- H. Reads ---------------------------------------------------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb;
begin
  r := dt.ok('mine', studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_owner', 'mine'));
  perform dt.eq('only mine', (select count(*) from jsonb_array_elements(r->'grants') g where g->>'mine' <> 'true')::text, '0');
  perform dt.eq('has grants', ((select count(*) from jsonb_array_elements(r->'grants')) > 0)::text, 'true');
  perform dt.eq('trends enabled flag', r->>'trendsEnabled', 'true');
  perform dt.eq('no email or user id leaks', (r::text ~ '(@|dv_admin|dv_owner2|dv_other)')::text, 'false');
  perform dt.err('member cannot list the location', $q$select studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_owner', 'location')$q$, '42501');
  r := dt.ok('location', studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_admin', 'location'));
  perform dt.eq('manager sees others', ((select count(*) from jsonb_array_elements(r->'grants') g where g->>'mine' = 'false') > 0)::text, 'true');
  perform dt.eq('manager role', r->>'role', 'ADMIN');
  perform dt.eq('other location invisible', (select count(*) from jsonb_array_elements(r->'grants') g where (g->>'deviceId') = dt.mac(3))::text, '0');
  r := dt.ok('substo', studio.studio_trends_device_grants_list('dv-sub-a', 'substo', 'dv_dual', 'mine'));
  perform dt.eq('substo sees only substo grants', (select count(*) from jsonb_array_elements(r->'grants') g where g->>'deviceId' <> dt.mac(4))::text, '0');
  perform dt.denied('wrong realm', studio.studio_trends_device_grants_list('dv-est-a', 'substo', 'dv_owner', 'mine'), 'wrong_realm');
  perform dt.err('not a member', $q$select studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_owner_b', 'mine')$q$, '42501');
  perform dt.err('bad scope', $q$select studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_owner', 'all')$q$, '22023');
  -- Device state in the list.
  r := studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_dual', 'mine');
  perform dt.eq('device online', (r->'grants'->0->'device'->>'online'), 'true');
  perform dt.eq('device label', (r->'grants'->0->'device'->>'label'), 'Dual Mac');
  r := studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_admin', 'mine');
  perform dt.eq('active leases listed for the owner', ((select count(*) from jsonb_array_elements(r->'grants') g where jsonb_array_length(g->'leases') > 0) > 0)::text, 'true');
end $$;

-- ---- I. Sweep ---------------------------------------------------------------------------------------------------------------
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.ok('sweep lease', dt.open('l_sw', 'dv-est-a', 'estio', 'dv_dual', 'dual_est', 'session-sweep-001', 'tiktok'));
  update studio.studio_trends_device_leases set expires_at = clock_timestamp() - interval '1 second', opened_at = clock_timestamp() - interval '5 seconds' where id = dt.gid('l_sw');
  r := studio.studio_trends_device_sweep(100);
  perform dt.eq('swept', r->>'stoppedLeases', '1');
  perform dt.eq('swept reason', dt.lstate('l_sw'), 'expired');
  perform dt.eq('sweep again', studio.studio_trends_device_sweep(100)->>'stoppedLeases', '0');
  perform dt.err('bad sweep limit', $q$select studio.studio_trends_device_sweep(0)$q$, '22023');
end $$;

-- ---- J. Table rules ---------------------------------------------------------------------------------------------------------
select dt.fresh();
do $$
begin
  -- A lease cannot point at another account's or device's grant: the composite foreign key names them all.
  perform dt.err('lease with a forged owner', format($q$insert into studio.studio_trends_device_leases(location_id, grant_id, app, owner_clerk_user_id, device_kind, device_id, operation, platform, grant_version, session_id, ttl_seconds, expires_at, limit_bytes, limit_seconds, limit_requests)
    select location_id, id, app, 'someone-else', device_kind, device_id, operation, 'youtube', 1, 'forged-session-1', 600, now() + interval '5 minutes', 1, 60, 1 from studio.studio_trends_device_grants where id = '%s'$q$, dt.gid('g_bytes')), '23503');
  perform dt.err('lease in another location', format($q$insert into studio.studio_trends_device_leases(location_id, grant_id, app, owner_clerk_user_id, device_kind, device_id, operation, platform, grant_version, session_id, ttl_seconds, expires_at, limit_bytes, limit_seconds, limit_requests)
    select 'dv-est-b', id, app, owner_clerk_user_id, device_kind, device_id, operation, 'youtube', 1, 'forged-session-2', 600, now() + interval '5 minutes', 1, 60, 1 from studio.studio_trends_device_grants where id = '%s'$q$, dt.gid('g_bytes')), '23503');
  perform dt.err('grant on an ios kind', $q$insert into studio.studio_trends_device_grants(location_id, app, owner_clerk_user_id, device_kind, device_id, operation, platforms, destinations, limit_bytes, limit_seconds, limit_requests, expires_at)
    values ('dv-est-a','estio','dv_owner','ios','abcdefgh12','device_relay','{youtube}','{youtube.com}',1,60,1, now() + interval '1 day')$q$, '23514');
  perform dt.err('mac grant with a cuid', $q$insert into studio.studio_trends_device_grants(location_id, app, owner_clerk_user_id, device_kind, device_id, operation, platforms, destinations, limit_bytes, limit_seconds, limit_requests, expires_at)
    values ('dv-est-a','estio','dv_owner','mac_companion','abcdefgh12','local_browser_read','{youtube}','{}',1,60,1, now() + interval '1 day')$q$, '23514');
  perform dt.err('android local browser row', $q$insert into studio.studio_trends_device_grants(location_id, app, owner_clerk_user_id, device_kind, device_id, operation, platforms, destinations, limit_bytes, limit_seconds, limit_requests, expires_at)
    values ('dv-est-a','estio','dv_owner','android_relay','abcdefgh12','local_browser_read','{youtube}','{}',1,60,1, now() + interval '1 day')$q$, '23514');
  perform dt.err('grant past 30 days', $q$insert into studio.studio_trends_device_grants(location_id, app, owner_clerk_user_id, device_kind, device_id, operation, platforms, destinations, limit_bytes, limit_seconds, limit_requests, expires_at)
    values ('dv-est-a','estio','dv_owner','android_relay','abcdefgh12','device_relay','{youtube}','{youtube.com}',1,60,1, now() + interval '31 days')$q$, '23514');
  perform dt.err('grant in a missing location', $q$insert into studio.studio_trends_device_grants(location_id, app, owner_clerk_user_id, device_kind, device_id, operation, platforms, destinations, limit_bytes, limit_seconds, limit_requests, expires_at)
    values ('nowhere','estio','dv_owner','android_relay','abcdefgh12','device_relay','{youtube}','{youtube.com}',1,60,1, now() + interval '1 day')$q$, '23503');
  perform dt.err('usage above limit', format($q$update studio.studio_trends_device_leases set used_bytes = limit_bytes + 1 where id = '%s'$q$, dt.gid('l_bytes')), '23514');
  perform dt.eq('lease ttl hard maximum', (select count(*) from studio.studio_trends_device_leases where ttl_seconds > 1800)::text, '0');
end $$;

-- ---- K. Nothing outside the Trends device tables changed -------------------------------------------------------------------
select dt.fresh();
do $$
declare v_now text := dt.untouched(); v_before text := (select digest from dt.baseline);
begin
  -- The device revoke and pause above changed revoked_at, paused and seen_at only. dt.untouched() ignores those.
  perform dt.eq('WhatsApp, SMS and Mac processing rows untouched', v_now, v_before);
  perform dt.eq('no jobs', (select count(*) from studio.studio_jobs)::text, '0');
  perform dt.eq('no notifications', (select count(*) from public."UserNotification")::text, '0');
end $$;

-- ---- L. The stop hook -------------------------------------------------------------------------------------------------------
create table dt.hook_log (location_id text, lease_ids uuid[], reason text);
create or replace function studio.studio_trends_device_leases_stopped(p_location_id text, p_lease_ids uuid[], p_reason text) returns void
language plpgsql security definer set search_path='' as $$
begin insert into dt.hook_log values (p_location_id, p_lease_ids, p_reason); end $$;
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.ok('hook grant', dt.grant('g_hook', 'dv-est-a', 'estio', 'dv_dual', 'mac_companion', dt.mac(7), 'local_browser_read', array['tiktok'], '{}'));
  perform dt.ok('hook lease', dt.open('l_hook', 'dv-est-a', 'estio', 'dv_dual', 'g_hook', 'session-hook-001', 'tiktok'));
  perform dt.ok('hook revoke', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_dual', dt.gid('g_hook'), null));
  perform dt.eq('hook saw the stop', (select count(*) from dt.hook_log where reason = 'grant_revoked' and dt.gid('l_hook') = any(lease_ids))::text, '1');
end $$;


-- ---- M. The restricted relay (subtask 3): capability, the gateway fence and the Mac token check -----------------------------------
create function dt.verify(p_lease text, p_loc text, p_kind text, p_device text, p_version bigint default null, p_verified boolean default true,
  p_ops text[] default null, p_min_proto int default 1, p_min_android text default '1.1') returns jsonb language sql as $$
  select studio.studio_trends_device_relay_lease_verify(p_loc, dt.gid(p_lease),
    coalesce(p_version, (select grant_version from studio.studio_trends_device_leases where id = dt.gid(p_lease))), p_kind, p_device, p_verified,
    coalesce(p_ops, dt.ops()), p_min_proto, p_min_android) $$;
select dt.fresh();
do $$
declare r jsonb; v_before text; v_renews int;
begin
  -- Version comparison.
  perform dt.eq('1.1 >= 1.1', studio.studio_trends_device_version_at_least('1.1', '1.1')::text, 'true');
  perform dt.eq('1.10 >= 1.9', studio.studio_trends_device_version_at_least('1.10', '1.9')::text, 'true');
  perform dt.eq('1.0 < 1.1', studio.studio_trends_device_version_at_least('1.0', '1.1')::text, 'false');
  perform dt.eq('2 >= 1.1', studio.studio_trends_device_version_at_least('2', '1.1')::text, 'true');
  perform dt.eq('suffix ignored', studio.studio_trends_device_version_at_least('2.0.1-beta', '1.1')::text, 'true');
  perform dt.eq('null version', studio.studio_trends_device_version_at_least(null, '1.1')::text, 'false');
  perform dt.eq('text version', studio.studio_trends_device_version_at_least('latest', '1.1')::text, 'false');
  perform dt.eq('bad minimum', studio.studio_trends_device_version_at_least('1.1', 'x')::text, 'false');
  -- Capability by device.
  perform dt.eq('android 1.1', coalesce(studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'android-dv-a-0001', 1, '1.1'), 'ok'), 'ok');
  perform dt.eq('android 2.0.1-beta', coalesce(studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'android-dv-a-0007', 1, '1.1'), 'ok'), 'ok');
  perform dt.eq('android 1.0', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'android-dv-a-0005', 1, '1.1'), 'companion_update_required');
  perform dt.eq('android silent', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'android-dv-a-0006', 1, '1.1'), 'companion_update_required');
  perform dt.eq('iphone never', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'ios-dv-a-000001', 1, '1.1'), 'companion_update_required');
  perform dt.eq('other location', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'android-dv-b-0001', 1, '1.1'), 'companion_update_required');
  perform dt.eq('unknown android', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'android-dv-a-9999', 1, '1.1'), 'companion_update_required');
  perform dt.eq('unknown kind', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'ios', 'ios-dv-a-000001', 1, '1.1'), 'companion_update_required');
  perform dt.eq('minimum raised', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'android_relay', 'android-dv-a-0001', 1, '1.2'), 'companion_update_required');
  perform dt.eq('mac protocol 1', coalesce(studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'mac_companion', dt.mac(11), 1, '1.1'), 'ok'), 'ok');
  perform dt.eq('mac protocol 1, minimum 2', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'mac_companion', dt.mac(11), 2, '1.1'), 'companion_update_required');
  perform dt.eq('mac without trendsRelay', studio.studio_trends_device_relay_denial('dv-est-a', 'estio', 'mac_companion', dt.mac(12), 1, '1.1'), 'companion_update_required');
  perform dt.eq('mac with other app', studio.studio_trends_device_relay_denial('dv-est-a', 'substo', 'mac_companion', dt.mac(11), 1, '1.1'), 'companion_update_required');

  -- Lease open refuses a device that cannot relay, and an iPhone, and tells only the owner.
  perform dt.ok('old android grant', dt.grant('relay_old', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0005', 'device_relay', array['youtube'], array['youtube.com']));
  perform dt.denied('old android open', dt.open('x', 'dv-est-a', 'estio', 'dv_admin', 'relay_old', 'session-rv-old1', 'youtube'), 'companion_update_required');
  perform dt.ok('silent android grant', dt.grant('relay_silent', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0006', 'device_relay', array['youtube'], array['youtube.com']));
  perform dt.denied('silent android open', dt.open('x', 'dv-est-a', 'estio', 'dv_admin', 'relay_silent', 'session-rv-old2', 'youtube'), 'companion_update_required');
  perform dt.ok('plain mac grant', dt.grant('relay_plain', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(12), 'device_relay', array['instagram'], array['instagram.com']));
  perform dt.denied('plain mac open', dt.open('x', 'dv-est-a', 'estio', 'dv_owner', 'relay_plain', 'session-rv-plain', 'instagram'), 'companion_update_required');
  perform dt.denied('another user learns nothing new', dt.open('x', 'dv-est-a', 'estio', 'dv_owner2', 'relay_plain', 'session-rv-plain', 'instagram'), 'not_owner');
  -- Local browser leases never ask for the relay capability.
  perform dt.ok('local lease on the plain mac', (select dt.grant('plain_read', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', dt.mac(12), 'local_browser_read', array['youtube'], '{}')));
  perform dt.ok('local lease opens', dt.open('l_plain_read', 'dv-est-a', 'estio', 'dv_owner', 'plain_read', 'session-rv-local', 'youtube'));

  -- The gateway fence on an Android lease.
  perform dt.ok('android relay grant', dt.grant('relay_rv', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'android-dv-a-0001', 'device_relay', array['youtube'], array['youtube.com']));
  perform dt.ok('android relay lease', dt.open('l_rv', 'dv-est-a', 'estio', 'dv_admin', 'relay_rv', 'session-rv-android', 'youtube'));
  select count(*), max(renew_count) into v_renews, v_renews from studio.studio_trends_device_leases where id = dt.gid('l_rv');
  v_before := (select renew_count::text || ':' || used_bytes::text || ':' || expires_at::text from studio.studio_trends_device_leases where id = dt.gid('l_rv'));
  r := dt.ok('verify android', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001'));
  perform dt.eq('principal app', r->'principal'->>'app', 'estio');
  perform dt.eq('principal user is the lease owner', r->'principal'->>'userId', 'dv_admin');
  perform dt.eq('principal location', r->'principal'->>'locationId', 'dv-est-a');
  perform dt.eq('platform', r->>'platform', 'youtube');
  perform dt.eq('destinations', r->'grant'->'destinations'::text->>0, 'youtube.com');
  perform dt.eq('limits carried', r->'lease'->'limits'->>'requests', '100');
  perform dt.eq('verify changes nothing', (select renew_count::text || ':' || used_bytes::text || ':' || expires_at::text from studio.studio_trends_device_leases where id = dt.gid('l_rv')), v_before);
  perform dt.denied('wrong device id', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0002'), 'lease_not_found');
  perform dt.denied('wrong device kind', dt.verify('l_rv', 'dv-est-a', 'mac_companion', dt.mac(2)), 'lease_not_found');
  perform dt.denied('wrong location', dt.verify('l_rv', 'dv-est-b', 'android_relay', 'android-dv-a-0001'), 'lease_not_found');
  perform dt.denied('wrong grant version', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001', (select grant_version + 1 from studio.studio_trends_device_leases where id = dt.gid('l_rv'))), 'version_stale');
  perform dt.denied('remote not verified', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001', null, false), 'remote_execution_unverified');
  perform dt.denied('operation off', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001', null, true, array['local_browser_share']), 'operation_disabled');
  perform dt.denied('no list', studio.studio_trends_device_relay_lease_verify('dv-est-a', dt.gid('l_rv'), dt.gver('relay_rv'), 'android_relay', 'android-dv-a-0001', true, null, 1, '1.1'), 'operation_disabled');
  perform dt.denied('minimum raised', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001', null, true, null, 1, '1.2'), 'companion_update_required');
  perform dt.eq('verify stopped nothing', dt.lstate('l_rv'), 'active');
  -- A local lease is not a relay lease.
  perform dt.denied('local lease', dt.verify('l_plain_read', 'dv-est-a', 'mac_companion', dt.mac(12)), 'lease_not_found');
  -- Device state.
  update public."DeviceTunnelBinding" set "lastSeenAt" = (current_timestamp at time zone 'UTC') - interval '2 minutes' where "deviceId" = 'android-dv-a-0001';
  r := dt.denied('tunnel offline', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001'), 'device_offline');
  perform dt.eq('why offline', r->>'why', 'tunnel_offline');
  perform dt.fresh();
  update public."SmsRelayDevice" set "tunnelRevokedAt" = current_timestamp where id = 'android-dv-a-0001';
  perform dt.denied('tunnel revoked', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001'), 'device_unsupported');
  update public."SmsRelayDevice" set "tunnelRevokedAt" = null where id = 'android-dv-a-0001';
  perform dt.ok('verify again', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001'));
  -- An outdated app stops the lease at the next renewal.
  update public."SmsRelayDevice" set "appVersion" = '1.0' where id = 'android-dv-a-0001';
  perform dt.denied('verify sees the old app', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001'), 'companion_update_required');
  perform dt.denied('renew stops the lease', dt.renew('l_rv', 'dv-est-a', 'estio', 'dv_admin'), 'companion_update_required');
  perform dt.eq('stopped as outdated', dt.lstate('l_rv'), 'companion_outdated');
  perform dt.denied('verify after stop', dt.verify('l_rv', 'dv-est-a', 'android_relay', 'android-dv-a-0001', (select grant_version from studio.studio_trends_device_leases where id = dt.gid('l_rv'))), 'lease_stopped');
  update public."SmsRelayDevice" set "appVersion" = '1.1' where id = 'android-dv-a-0001';
  -- A revoked grant and a changed grant.
  perform dt.ok('second android lease', dt.open('l_rv2', 'dv-est-a', 'estio', 'dv_admin', 'relay_rv', 'session-rv-android2', 'youtube'));
  perform dt.ok('grant narrowed', studio.studio_trends_device_grant_update('dv-est-a', 'estio', 'dv_admin', dt.gid('relay_rv'), dt.gver('relay_rv'), array['youtube'], array['youtube.com'], clock_timestamp() + interval '3 days'));
  perform dt.denied('verify after a grant change', dt.verify('l_rv2', 'dv-est-a', 'android_relay', 'android-dv-a-0001'), 'lease_stopped');
  perform dt.denied('renew after a grant change', dt.renew('l_rv2', 'dv-est-a', 'estio', 'dv_admin'), 'lease_stopped');
  perform dt.eq('stopped as changed', dt.lstate('l_rv2'), 'grant_changed');
  perform dt.ok('third android lease', dt.open('l_rv3', 'dv-est-a', 'estio', 'dv_admin', 'relay_rv', 'session-rv-android3', 'youtube'));
  perform dt.ok('revoke', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_admin', dt.gid('relay_rv'), null));
  perform dt.denied('verify after revoke', dt.verify('l_rv3', 'dv-est-a', 'android_relay', 'android-dv-a-0001', (select grant_version from studio.studio_trends_device_leases where id = dt.gid('l_rv3'))), 'lease_stopped');
  -- iPhone: a grant for it is refused and nothing can open.
  perform dt.denied('iphone grant', dt.grant('x', 'dv-est-a', 'estio', 'dv_admin', 'android_relay', 'ios-dv-a-000001', 'device_relay', array['youtube'], array['youtube.com']), 'device_unsupported');
  perform dt.eq('no lease on the iphone', (select count(*) from studio.studio_trends_device_leases where device_id = 'ios-dv-a-000001')::text, '0');
end $$;

select dt.fresh();
do $$
declare r jsonb; v_mac text := dt.mac(11);
begin
  -- A Mac that reports the capability.
  perform dt.ok('relay mac grant', dt.grant('relay_mac', 'dv-est-a', 'estio', 'dv_owner', 'mac_companion', v_mac, 'device_relay', array['instagram'], array['instagram.com']));
  perform dt.ok('relay mac lease', dt.open('l_mac', 'dv-est-a', 'estio', 'dv_owner', 'relay_mac', 'session-rv-mac-1', 'instagram'));
  r := dt.ok('verify mac', dt.verify('l_mac', 'dv-est-a', 'mac_companion', v_mac));
  perform dt.eq('mac platform', r->>'platform', 'instagram');
  -- Token check: the right Mac, a lease of another device, a bad token.
  r := dt.ok('token lease', studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '2', 'estio', dt.gid('l_mac'), true, dt.ops(), 1, '1.1'));
  perform dt.eq('token lease names the Mac lease', r->'lease'->>'deviceId', v_mac);
  perform dt.denied('another Mac', studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '4', 'estio', dt.gid('l_mac'), true, dt.ops(), 1, '1.1'), 'lease_not_found');
  perform dt.denied('android lease with a Mac token', studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '2', 'estio', dt.gid('l_rv3'), true, dt.ops(), 1, '1.1'), 'lease_not_found');
  perform dt.err('token of another app', format($q$select studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '2', 'substo', '%s', true, dt.ops(), 1, '1.1')$q$, dt.gid('l_mac')), '42501');
  perform dt.err('unknown token', format($q$select studio.studio_trends_device_relay_token_lease('9' || repeat('0', 63), 'estio', '%s', true, dt.ops(), 1, '1.1')$q$, dt.gid('l_mac')), '42501');
  perform dt.err('short token', format($q$select studio.studio_trends_device_relay_token_lease('abc', 'estio', '%s', true, dt.ops(), 1, '1.1')$q$, dt.gid('l_mac')), '22023');
  perform dt.denied('token not verified', studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '2', 'estio', dt.gid('l_mac'), false, dt.ops(), 1, '1.1'), 'remote_execution_unverified');
  perform dt.denied('token minimum raised', studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '2', 'estio', dt.gid('l_mac'), true, dt.ops(), 2, '1.1'), 'companion_update_required');
  -- Renewal by the Mac passes; once the Mac stops reporting the capability the renewal stops the lease.
  perform dt.ok('mac renews', studio.studio_trends_device_lease_renew_by_device(repeat('1', 63) || '2', 'estio', dt.gid('l_mac'), 0, 0, true, dt.ops()));
  update studio.studio_devices set report = report - 'trendsRelay' where id = v_mac::uuid;
  perform dt.denied('mac renews without the capability', studio.studio_trends_device_lease_renew_by_device(repeat('1', 63) || '2', 'estio', dt.gid('l_mac'), 0, 0, true, dt.ops()), 'companion_update_required');
  perform dt.eq('mac lease stopped as outdated', dt.lstate('l_mac'), 'companion_outdated');
  update studio.studio_devices set report = report || '{"trendsRelay":{"protocolVersion":1}}'::jsonb where id = v_mac::uuid;
  -- Revoking the Mac stops the relay lease with the existing trigger.
  perform dt.ok('mac lease again', dt.open('l_mac2', 'dv-est-a', 'estio', 'dv_owner', 'relay_mac', 'session-rv-mac-2', 'instagram'));
  update studio.studio_devices set revoked_at = clock_timestamp() where id = v_mac::uuid;
  perform dt.eq('revoke stops the relay lease', dt.lstate('l_mac2'), 'device_revoked');
  perform dt.err('revoked token', format($q$select studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '2', 'estio', '%s', true, dt.ops(), 1, '1.1')$q$, dt.gid('l_mac2')), '42501');
end $$;

-- Nothing the relay SQL does changes the SMS, WhatsApp or tunnel rows (the appVersion edits above are restored).
select dt.fresh();
do $$ begin
  perform dt.eq('relay SQL left the SMS and tunnel rows alone', dt.untouched(), (select digest from dt.baseline));
end $$;

-- ---- N. The cloud browser claim and its relay fence ------------------------------------------------------------------------
create function dt.claim(p_lease text, p_user text, p_host text, p_platform text default 'instagram', p_loc text default 'dv-est-a',
  p_app text default 'estio', p_version bigint default null, p_ops text[] default dt.ops()) returns jsonb language sql as $$
  select studio.studio_trends_device_cloud_claim(p_loc, p_app, p_user, dt.gid(p_lease),
    coalesce(p_version, (select grant_version from studio.studio_trends_device_leases where id = dt.gid(p_lease))),
    p_platform, p_host, true, p_ops, 1, '1.1') $$;
select dt.fresh();
do $$
declare r jsonb;
begin
  perform dt.denied('only the exact owner claims it', dt.claim('l_cloud', 'dv_owner', 'www.instagram.com'), 'lease_not_found');
  perform dt.denied('wrong app cannot claim', dt.claim('l_cloud', 'dv_admin', 'www.instagram.com', p_app => 'substo'), 'lease_not_found');
  perform dt.denied('wrong Location cannot claim', dt.claim('l_cloud', 'dv_admin', 'www.instagram.com', p_loc => 'dv-est-b'), 'lease_not_found');
  perform dt.denied('wrong platform cannot claim', dt.claim('l_cloud', 'dv_admin', 'www.instagram.com', p_platform => 'youtube'), 'platform_not_granted');
  perform dt.denied('wrong version cannot claim', dt.claim('l_cloud', 'dv_admin', 'www.instagram.com', p_version => dt.gver('cloud') + 1), 'version_stale');
  perform dt.denied('both switches matter', dt.claim('l_cloud', 'dv_admin', 'www.instagram.com', p_ops => array['cloud_browser']), 'operation_disabled');
  perform dt.denied('outside grant cannot claim', dt.claim('l_cloud', 'dv_admin', 'cdninstagram.com'), 'destination_not_allowed');
  r := dt.ok('Mac can attach before the claim', studio.studio_trends_device_relay_token_lease(repeat('1', 63) || '4', 'estio', dt.gid('l_cloud'), true, dt.ops(), 1, '1.1'));
  perform dt.eq('unclaimed Mac lease has no browser host', (r->>'cloudTargetHost' is null)::text, 'true');
  r := dt.ok('exact owner claims once', dt.claim('l_cloud', 'dv_admin', 'www.instagram.com'));
  perform dt.eq('host returned', r->>'cloudTargetHost', 'www.instagram.com');
  perform dt.denied('retry cannot launch a second profile', dt.claim('l_cloud', 'dv_admin', 'instagram.com'), 'session_in_use');
  r := dt.ok('gateway sees exact host', dt.verify('l_cloud', 'dv-est-a', 'mac_companion', dt.mac(13)));
  perform dt.eq('claim cannot be changed', r->>'cloudTargetHost', 'www.instagram.com');
  perform dt.eq('document is not interactive', r->>'cloudInteractive', 'false');
  perform dt.ok('owner revokes', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_admin', dt.gid('cloud'), null));
  perform dt.denied('revoked owner claim is closed', dt.verify('l_cloud', 'dv-est-a', 'mac_companion', dt.mac(13)), 'lease_stopped');
end $$;

-- Interactive claims bind the current connection version and cannot widen an anonymous claim.
select dt.fresh();
do $$
declare r jsonb; v_claim uuid; v_doc uuid; v_version uuid;
begin
  perform dt.ok('new unbound cloud grant', dt.grant('plain_cloud', 'dv-est-a', 'estio', 'dv_admin', 'mac_companion', dt.mac(13),
    'cloud_browser', array['instagram'], array['instagram.com']));
  perform dt.ok('unbound cloud lease', dt.open('l_plain_cloud', 'dv-est-a', 'estio', 'dv_admin', 'plain_cloud', 'session-plain-cloud', 'instagram'));
  perform dt.denied('interactive claim requires a connection', studio.studio_trends_device_cloud_interactive_claim(
    'dv-est-a', 'estio', 'dv_admin', dt.gid('l_plain_cloud'), dt.gver('plain_cloud'), 'instagram', 'www.instagram.com', true, dt.ops(), 1, '1.1'), 'connection_unavailable');

  insert into studio.platform_google_youtube_connections(app, clerk_user_id, client_id, refresh_cipher, granted_scopes)
    values ('estio', 'dv_admin', 'client-1', '{"ciphertext":"x","iv":"y","authTag":"z","keyId":"v1"}', array['https://www.googleapis.com/auth/youtube.readonly'])
    returning version into v_version;
  perform dt.ok('owner bound permission', dt.grant('owner_cloud', 'dv-est-a', 'estio', 'dv_admin', 'mac_companion', dt.mac(13),
    'cloud_browser', array['youtube'], array['youtube.com', 'accounts.google.com'], 7, 100000, 600, 100, 'google_youtube:estio:dv_admin'));
  perform dt.ok('owner browser lease', dt.open('l_interactive', 'dv-est-a', 'estio', 'dv_admin', 'owner_cloud', 'session-interactive', 'youtube'));
  v_claim := dt.gid('l_interactive');
  perform dt.denied('team member cannot attach', studio.studio_trends_device_cloud_interactive_claim(
    'dv-est-a', 'estio', 'dv_owner', v_claim, 1, 'youtube', 'www.youtube.com', true, dt.ops(), 1, '1.1'), 'lease_not_found');
  perform dt.denied('foreign app cannot attach', studio.studio_trends_device_cloud_interactive_claim(
    'dv-est-a', 'substo', 'dv_admin', v_claim, 1, 'youtube', 'www.youtube.com', true, dt.ops(), 1, '1.1'), 'lease_not_found');
  perform dt.denied('foreign tenant cannot attach', studio.studio_trends_device_cloud_interactive_claim(
    'dv-est-b', 'estio', 'dv_admin', v_claim, 1, 'youtube', 'www.youtube.com', true, dt.ops(), 1, '1.1'), 'lease_not_found');

  r := dt.ok('connection owner claims', studio.studio_trends_device_cloud_interactive_claim(
    'dv-est-a', 'estio', 'dv_admin', v_claim, 1, 'youtube', 'www.youtube.com', true, dt.ops(), 1, '1.1'));
  perform dt.eq('interactive flag', r->>'cloudInteractive', 'true');
  perform dt.eq('connection version', r->>'cloudConnectionVersion', v_version::text);
  r := dt.ok('gateway sees interactive flag', dt.verify('l_interactive', 'dv-est-a', 'mac_companion', dt.mac(13)));
  perform dt.eq('gateway sees the connection version', r->>'cloudConnectionVersion', v_version::text);
  perform dt.denied('an anonymous claim cannot reuse an interactive lease', dt.claim('l_interactive', 'dv_admin', 'www.youtube.com', 'youtube'), 'session_in_use');

  perform dt.ok('another lease for a document', dt.open('l_bound_doc', 'dv-est-a', 'estio', 'dv_admin', 'owner_cloud', 'session-bound-doc', 'youtube'));
  v_doc := dt.gid('l_bound_doc');
  perform dt.ok('bound document claim', dt.claim('l_bound_doc', 'dv_admin', 'www.youtube.com', 'youtube'));
  perform dt.denied('interactive claim cannot widen a document lease', studio.studio_trends_device_cloud_interactive_claim(
    'dv-est-a', 'estio', 'dv_admin', v_doc, 1, 'youtube', 'www.youtube.com', true, dt.ops(), 1, '1.1'), 'session_in_use');

  update studio.platform_google_youtube_connections set version = gen_random_uuid() where app='estio' and clerk_user_id='dv_admin';
  perform dt.denied('YouTube reconnect invalidates the interactive route', dt.verify('l_interactive', 'dv-est-a', 'mac_companion', dt.mac(13)), 'connection_unavailable');
  perform dt.ok('owner revokes interactive permission', studio.studio_trends_device_grant_revoke('dv-est-a', 'estio', 'dv_admin', dt.gid('owner_cloud'), null));
  perform dt.denied('revoke stops the route', dt.verify('l_interactive', 'dv-est-a', 'mac_companion', dt.mac(13)), 'lease_stopped');
end $$;

select 'Studio Trends device consent SQL assertions passed' as result;
