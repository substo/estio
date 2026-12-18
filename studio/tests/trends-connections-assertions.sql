-- Studio Trends phase 3 (T1) connections: real SQL assertions. Every check raises on failure (psql runs with ON_ERROR_STOP).
-- Run after every Studio migration through 20261219296000_studio_trends_connections and trends-inbox-fixture.sql.
-- No network, no providers, no production data. Ciphertexts below are inert test strings, not secrets.
create schema ct;

create function ct.eq(p_label text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'ASSERT FAILED [%]: got <%> want <%>', p_label, p_got, p_want; end if;
end $$;

-- Runs p_sql and requires it to fail with p_state (and optionally the message text).
create function ct.err(p_label text, p_sql text, p_state text, p_msg text default null) returns void language plpgsql as $$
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

-- Connection commands never create records, jobs, job events or notices.
create function ct.counts() returns jsonb language sql as $$
  select jsonb_build_object('records',(select count(*) from studio.studio_records),'jobs',(select count(*) from studio.studio_jobs),
    'job_events',(select count(*) from studio.studio_job_events),'notices',(select count(*) from public."UserNotification"))
$$;
create table ct.baseline as select ct.counts() as counts;

-- The hook T2 replaces. Here it logs every call so the tests can see when access was revoked.
create table ct.hook_log (id bigserial primary key, app text, location_id text, connection_ids text[]);
create or replace function studio.studio_trends_connections_revoked(p_app text, p_location_id text, p_connection_ids text[]) returns void
language plpgsql security definer set search_path='' as $$
begin insert into ct.hook_log(app, location_id, connection_ids) values (p_app, p_location_id, p_connection_ids); end $$;

create function ct.h(n int) returns text language sql immutable as $$ select lpad(to_hex(n), 64, '0') $$;
create function ct.cipher(p text default 'a') returns jsonb language sql immutable as
  $$ select jsonb_build_object('ciphertext', encode(convert_to('cipher-'||p,'UTF8'),'base64'), 'iv', 'aXY=', 'authTag', 'dGFn', 'keyId', 'v1') $$;

-- Connect through the real begin / consume / commit sequence. Returns the commit result.
create function ct.connect(p_app text, p_user text, p_provider text, p_n int, p_types text[], p_scopes text[] default null, p_client text default 'client-1') returns boolean
language plpgsql as $$
declare ok boolean;
begin
  perform ct.eq('begin '||p_user, studio.platform_trends_oauth('begin', p_app, p_user, p_provider, ct.h(1000+p_n), ct.h(p_n))::text, 'true');
  perform ct.eq('consume '||p_user, studio.platform_trends_oauth('consume', p_app, p_user, p_provider, ct.h(1000+p_n), ct.h(p_n))::text, 'true');
  return studio.platform_trends_oauth('commit', p_app, p_user, p_provider, ct.h(1000+p_n), ct.h(p_n), p_client, ct.cipher('access'),
    case when p_provider = 'tiktok' then ct.cipher('refresh') else null end,
    coalesce(p_scopes, case when p_provider = 'meta' then array['instagram_basic','pages_show_list','pages_read_engagement'] else array['user.info.basic','video.list'] end),
    case when p_provider = 'tiktok' then array['display_api'] else array[]::text[] end, p_types,
    '[{"platform":"instagram","id":"17841400000000000","name":"fixture"}]'::jsonb, 'provider-user', now() + interval '60 days',
    case when p_provider = 'tiktok' then now() + interval '365 days' else null end);
end $$;
create function ct.version(p_app text, p_user text, p_provider text) returns uuid language sql as $$
  select version from studio.platform_trends_connections where app = p_app and clerk_user_id = p_user and provider = p_provider $$;
create function ct.locs(p_app text, p_id text, p_version uuid) returns text language sql as $$
  select array_to_string(studio.studio_trends_connection_shared_locations(p_app, p_id, p_version), ',') $$;
create function ct.active_shares(p_id text) returns text language sql as $$
  select count(*)::text from studio.studio_trends_connection_shares where connection_id = p_id and revoked_at is null $$;
create function ct.hooks() returns int language sql as $$ select count(*)::int from ct.hook_log $$;

-- Fixture people (trends-inbox-fixture.sql): Estio A has tr_admin_a, tr_member_a, tr_member_a2, tr_removed; Estio B has tr_admin_b, tr_member_b;
-- Substo A has tr_sub_admin, tr_sub_member; tr_dual is a member of Estio A and an admin of Substo A.

-- ---- 1. The OAuth state is single use, session bound and short-lived ---------------------------------------------------------
select ct.eq('begin', studio.platform_trends_oauth('begin','estio','tr_member_a','meta',ct.h(2001),ct.h(1))::text, 'true');
select ct.eq('wrong session cannot consume', studio.platform_trends_oauth('consume','estio','tr_member_a','meta',ct.h(2999),ct.h(1))::text, 'false');
select ct.eq('wrong provider cannot consume', studio.platform_trends_oauth('consume','estio','tr_member_a','tiktok',ct.h(2001),ct.h(1))::text, 'false');
select ct.eq('another user cannot consume', studio.platform_trends_oauth('consume','estio','tr_member_a2','meta',ct.h(2001),ct.h(1))::text, 'false');
select ct.eq('commit before consume is refused', studio.platform_trends_oauth('commit','estio','tr_member_a','meta',ct.h(2001),ct.h(1),'client-1',ct.cipher(),null,
  array['instagram_basic'],array[]::text[],array['instagram_professional'],'[]'::jsonb,'u',null,null)::text, 'false');
select ct.eq('no connection after a refused commit', (select count(*)::text from studio.platform_trends_connections where clerk_user_id='tr_member_a'), '0');
select ct.eq('consume once', studio.platform_trends_oauth('consume','estio','tr_member_a','meta',ct.h(2001),ct.h(1))::text, 'true');
select ct.eq('consume twice is refused', studio.platform_trends_oauth('consume','estio','tr_member_a','meta',ct.h(2001),ct.h(1))::text, 'false');
select ct.eq('commit after consume', studio.platform_trends_oauth('commit','estio','tr_member_a','meta',ct.h(2001),ct.h(1),'client-1',ct.cipher(),null,
  array['instagram_basic','pages_show_list'],array[]::text[],array['instagram_professional','facebook_page'],'[{"platform":"facebook","id":"1","name":"Page"}]'::jsonb,'u',now()+interval '60 days',null)::text, 'true');
select ct.eq('the used state is gone', (select count(*)::text from studio.platform_trends_oauth_states where clerk_user_id='tr_member_a'), '0');
select ct.eq('replayed commit is refused', studio.platform_trends_oauth('commit','estio','tr_member_a','meta',ct.h(2001),ct.h(1),'client-1',ct.cipher(),null,
  array['instagram_basic'],array[]::text[],array['instagram_professional'],'[]'::jsonb,'u',null,null)::text, 'false');
-- A new begin replaces the earlier pending state for the same user and provider.
select studio.platform_trends_oauth('begin','estio','tr_member_a2','meta',ct.h(2002),ct.h(2));
select studio.platform_trends_oauth('begin','estio','tr_member_a2','meta',ct.h(2002),ct.h(3));
select ct.eq('one pending state per user and provider', (select count(*)::text from studio.platform_trends_oauth_states where clerk_user_id='tr_member_a2' and provider='meta'), '1');
select ct.eq('the replaced state cannot be consumed', studio.platform_trends_oauth('consume','estio','tr_member_a2','meta',ct.h(2002),ct.h(2))::text, 'false');
-- An expired state cannot be consumed or committed.
update studio.platform_trends_oauth_states set expires_at = now() - interval '1 minute' where clerk_user_id='tr_member_a2';
select ct.eq('expired state cannot be consumed', studio.platform_trends_oauth('consume','estio','tr_member_a2','meta',ct.h(2002),ct.h(3))::text, 'false');
-- A state is not shared between providers: the same user can hold one pending state for each.
select studio.platform_trends_oauth('begin','estio','tr_member_a2','tiktok',ct.h(2003),ct.h(4));
select studio.platform_trends_oauth('begin','estio','tr_member_a2','meta',ct.h(2004),ct.h(5));
select ct.eq('states for two providers', (select count(*)::text from studio.platform_trends_oauth_states where clerk_user_id='tr_member_a2' and expires_at > now()), '2');
select ct.err('bad action', $$select studio.platform_trends_oauth('steal','estio','tr_member_a','meta',repeat('a',64),repeat('b',64))$$, '22023');
select ct.err('bad provider', $$select studio.platform_trends_oauth('begin','estio','tr_member_a','google',repeat('a',64),repeat('b',64))$$, '22023');
select ct.err('bad state hash', $$select studio.platform_trends_oauth('begin','estio','tr_member_a','meta',repeat('a',64),'not-a-hash')$$, '22023');
select ct.err('bad app', $$select studio.platform_trends_oauth('begin','other','tr_member_a','meta',repeat('a',64),repeat('b',64))$$, '22023');

-- ---- 2. Commit validation: only well-formed ciphertext and scopes are stored -------------------------------------------------
select studio.platform_trends_oauth('begin','estio','tr_member_a2','meta',ct.h(2010),ct.h(10));
select studio.platform_trends_oauth('consume','estio','tr_member_a2','meta',ct.h(2010),ct.h(10));
select ct.err('malformed cipher', format($f$select studio.platform_trends_oauth('commit','estio','tr_member_a2','meta',%L,%L,'c','{"ciphertext":"x"}'::jsonb,null,array['a'],array[]::text[],array['instagram_professional'],'[]'::jsonb,null,null,null)$f$, ct.h(2010), ct.h(10)), '22023');
select ct.err('no scopes', format($f$select studio.platform_trends_oauth('commit','estio','tr_member_a2','meta',%L,%L,'c',%L::jsonb,null,array[]::text[],array[]::text[],array['instagram_professional'],'[]'::jsonb,null,null,null)$f$, ct.h(2010), ct.h(10), ct.cipher()), '22023');
select ct.err('tiktok type under meta', format($f$select studio.platform_trends_oauth('commit','estio','tr_member_a2','meta',%L,%L,'c',%L::jsonb,null,array['a'],array[]::text[],array['tiktok_user'],'[]'::jsonb,null,null,null)$f$, ct.h(2010), ct.h(10), ct.cipher()), '22023');
select ct.err('unknown account type', format($f$select studio.platform_trends_oauth('commit','estio','tr_member_a2','meta',%L,%L,'c',%L::jsonb,null,array['a'],array[]::text[],array['facebook_profile'],'[]'::jsonb,null,null,null)$f$, ct.h(2010), ct.h(10), ct.cipher()), '22023');
select ct.err('external accounts must be an array', format($f$select studio.platform_trends_oauth('commit','estio','tr_member_a2','meta',%L,%L,'c',%L::jsonb,null,array['a'],array[]::text[],array['facebook_page'],'{}'::jsonb,null,null,null)$f$, ct.h(2010), ct.h(10), ct.cipher()), '22023');
select ct.eq('nothing stored by refused commits', (select count(*)::text from studio.platform_trends_connections where clerk_user_id='tr_member_a2'), '0');

-- ---- 3. Reconnect produces a new version and keeps one row ------------------------------------------------------------------
select ct.eq('first version exists', (ct.version('estio','tr_member_a','meta') is not null)::text, 'true');
create table ct.v as select ct.version('estio','tr_member_a','meta') as v1;
select ct.eq('reconnect', ct.connect('estio','tr_member_a','meta',20,array['instagram_professional','facebook_page'])::text, 'true');
select ct.eq('reconnect changes the version', (ct.version('estio','tr_member_a','meta') <> (select v1 from ct.v))::text, 'true');
select ct.eq('one connection row per user and provider', (select count(*)::text from studio.platform_trends_connections where app='estio' and clerk_user_id='tr_member_a' and provider='meta'), '1');
select ct.eq('the same user keeps a separate row per provider', ct.connect('estio','tr_member_a','tiktok',21,array['tiktok_user'])::text, 'true');
select ct.eq('two providers, two rows', (select count(*)::text from studio.platform_trends_connections where clerk_user_id='tr_member_a'), '2');
-- The same Clerk id in another app is a different principal.
select ct.eq('same id in the other app', ct.connect('substo','tr_dual','meta',22,array['facebook_page'])::text, 'true');
select ct.eq('rows are per app', (select count(*)::text from studio.platform_trends_connections where clerk_user_id='tr_dual'), '1');

-- ---- 4. Sharing is owner only, same realm, member only ----------------------------------------------------------------------
select ct.eq('owner shares instagram with Estio A',
  (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)->>'shared'), 'true');
select ct.eq('active share', ct.active_shares('meta_instagram:estio:tr_member_a'), '1');
select ct.eq('sharing again is idempotent', (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)->>'changed'), 'false');
select ct.eq('still one active share', ct.active_shares('meta_instagram:estio:tr_member_a'), '1');
select ct.err('a non-owner cannot share another user''s connection', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a2','meta_instagram:estio:tr_member_a',true)$$, '42501', 'connection_not_owned');
select ct.err('an admin cannot share a member''s connection', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_admin_a','meta_instagram:estio:tr_member_a',true)$$, '42501', 'connection_not_owned');
select ct.err('the connection id app must equal the caller app', $$select studio.studio_trends_share_connection('trends-sub-a','substo','tr_dual','meta_facebook:estio:tr_dual',true)$$, '42501', 'connection_not_owned');
select ct.err('a bad connection id', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','conn_ig_1',true)$$, '22023');
select ct.err('an unknown prefix', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','threads:estio:tr_member_a',true)$$, '22023');
select ct.err('a null share flag', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',null)$$, '22023');
-- Cross-Location: the owner is not a member of Estio B.
select ct.err('owner cannot share with a Location they do not belong to', $$select studio.studio_trends_share_connection('trends-est-b','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)$$, '42501', 'not_member');
-- Cross-realm: the Estio user cannot share with the Substo Location, and the dual account cannot share Estio data with it.
select ct.err('estio owner cannot share with a substo Location', $$select studio.studio_trends_share_connection('trends-sub-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)$$, '42501', 'not_member');
select ct.eq('estio connection of the dual account', ct.connect('estio','tr_dual','meta',23,array['instagram_professional'])::text, 'true');
select ct.err('dual account: estio connection, substo Location', $$select studio.studio_trends_share_connection('trends-sub-a','estio','tr_dual','meta_instagram:estio:tr_dual',true)$$, '42501', 'not_member');
select ct.eq('dual account: substo connection with the substo Location', (studio.studio_trends_share_connection('trends-sub-a','substo','tr_dual','meta_facebook:substo:tr_dual',true)->>'shared'), 'true');
select ct.err('unknown Location', $$select studio.studio_trends_share_connection('trends-nowhere','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)$$, '42501', 'not_member');
-- The connection must exist, be active and hold the platform's account type.
select ct.err('facebook share needs a facebook page account', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_dual','meta_facebook:estio:tr_dual',true)$$, '55000', 'connection_not_active');
select ct.err('no tiktok connection', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a2','tiktok:estio:tr_member_a2',true)$$, '55000', 'connection_not_active');
select ct.err('no youtube connection', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a2','google_youtube:estio:tr_member_a2',true)$$, '55000', 'connection_not_active');

-- ---- 5. The share lookup: version bound, member bound ---------------------------------------------------------------------
create table ct.ig as select ct.version('estio','tr_member_a','meta') as v;
select ct.eq('lookup lists the Location', ct.locs('estio','meta_instagram:estio:tr_member_a',(select v from ct.ig)), 'trends-est-a');
select ct.eq('lookup with another version lists none', ct.locs('estio','meta_instagram:estio:tr_member_a',gen_random_uuid()), '');
select ct.eq('lookup under the other app lists none', ct.locs('substo','meta_instagram:estio:tr_member_a',(select v from ct.ig)), '');
select ct.eq('lookup for the facebook id lists none (not shared)', ct.locs('estio','meta_facebook:estio:tr_member_a',(select v from ct.ig)), '');
select ct.eq('share the facebook id too',(studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_facebook:estio:tr_member_a',true)->>'shared'), 'true');
select ct.eq('facebook lookup', ct.locs('estio','meta_facebook:estio:tr_member_a',(select v from ct.ig)), 'trends-est-a');
-- Reconnect: the share keeps the old version, so it no longer matches until the owner shares again.
select ct.eq('reconnect again', ct.connect('estio','tr_member_a','meta',30,array['instagram_professional','facebook_page'])::text, 'true');
select ct.eq('share row still active after a reconnect', ct.active_shares('meta_instagram:estio:tr_member_a'), '1');
select ct.eq('the new version matches no share', ct.locs('estio','meta_instagram:estio:tr_member_a',ct.version('estio','tr_member_a','meta')), '');
select ct.eq('the old version no longer names the connection but still matches the share row', ct.locs('estio','meta_instagram:estio:tr_member_a',(select v from ct.ig)), 'trends-est-a');
select ct.eq('re-share binds the share to the new version', (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)->>'changed'), 'true');
select ct.eq('the new version matches after re-share', ct.locs('estio','meta_instagram:estio:tr_member_a',ct.version('estio','tr_member_a','meta')), 'trends-est-a');
select ct.eq('still one active share row', ct.active_shares('meta_instagram:estio:tr_member_a'), '1');
-- A removed owner: the share exists but the lookup is empty. Membership returning restores it.
select ct.eq('tr_removed connects', ct.connect('estio','tr_removed','tiktok',31,array['tiktok_user'])::text, 'true');
select ct.eq('tr_removed shares tiktok with Estio A', (studio.studio_trends_share_connection('trends-est-a','estio','tr_removed','tiktok:estio:tr_removed',true)->>'shared'), 'true');
select ct.eq('tiktok lookup', ct.locs('estio','tiktok:estio:tr_removed',ct.version('estio','tr_removed','tiktok')), 'trends-est-a');
create table ct.removed_role as select * from public."UserLocationRole" where "userId" = 'estio:tr_removed' and "locationId" = 'trends-est-a';
delete from public."UserLocationRole" where "userId" = 'estio:tr_removed' and "locationId" = 'trends-est-a';
select ct.eq('removed owner: no shared Locations', ct.locs('estio','tiktok:estio:tr_removed',ct.version('estio','tr_removed','tiktok')), '');
select ct.eq('removed owner: the share row is still stored', ct.active_shares('tiktok:estio:tr_removed'), '1');
select ct.err('removed owner cannot share again', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_removed','tiktok:estio:tr_removed',true)$$, '42501', 'not_member');
insert into public."UserLocationRole" select * from ct.removed_role;
select ct.eq('owner back in the Location: the share applies again', ct.locs('estio','tiktok:estio:tr_removed',ct.version('estio','tr_removed','tiktok')), 'trends-est-a');
-- The same user moved to another realm's Location of the same id is not possible; a Location in another realm never matches.
select ct.eq('tiktok lookup under substo is empty', ct.locs('substo','tiktok:estio:tr_removed',ct.version('estio','tr_removed','tiktok')), '');

-- ---- 6. Unshare and the revoke hook --------------------------------------------------------------------------------------
create table ct.mark as select ct.hooks() as n;
select ct.err('a non-owner cannot unshare', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_admin_a','meta_instagram:estio:tr_member_a',false)$$, '42501', 'connection_not_owned');
select ct.eq('unshare', (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',false)->>'changed'), 'true');
select ct.eq('no active share after unshare', ct.active_shares('meta_instagram:estio:tr_member_a'), '0');
select ct.eq('the revoke hook ran for the Location', (select location_id||'|'||connection_ids[1] from ct.hook_log order by id desc limit 1), 'trends-est-a|meta_instagram:estio:tr_member_a');
select ct.eq('unshare is idempotent', (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',false)->>'changed'), 'false');
select ct.eq('an idempotent unshare calls no hook', (ct.hooks() - (select n from ct.mark))::text, '1');
select ct.eq('the revoked share is kept as history', (select count(*)::text from studio.studio_trends_connection_shares where connection_id='meta_instagram:estio:tr_member_a' and revoked_at is not null), '1');
select ct.eq('lookup after unshare', ct.locs('estio','meta_instagram:estio:tr_member_a',ct.version('estio','tr_member_a','meta')), '');
select ct.eq('share again after unshare', (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)->>'shared'), 'true');
select ct.eq('a new row, one active', ct.active_shares('meta_instagram:estio:tr_member_a'), '1');
select ct.err('two active shares of one connection and Location cannot coexist', $$insert into studio.studio_trends_connection_shares(location_id, app, connection_id, platform, owner_clerk_user_id, connection_version)
  values ('trends-est-a','estio','meta_instagram:estio:tr_member_a','instagram','tr_member_a',gen_random_uuid())$$, '23505');
select ct.err('a share row must name its owner in the connection id', $$insert into studio.studio_trends_connection_shares(location_id, app, connection_id, platform, owner_clerk_user_id, connection_version)
  values ('trends-est-b','estio','meta_instagram:estio:tr_member_a','instagram','tr_admin_b',gen_random_uuid())$$, '23514');
-- The unshare of a Location the owner left needs no membership.
select ct.eq('removed owner can still unshare', (studio.studio_trends_share_connection('trends-est-a','estio','tr_removed','tiktok:estio:tr_removed',false)->>'changed'), 'true');

-- ---- 7. The YouTube profile connection can be shared too -------------------------------------------------------------------
insert into studio.platform_google_youtube_connections(app, clerk_user_id, client_id, refresh_cipher, granted_scopes)
  values ('estio','tr_member_a2','client-1',ct.cipher('yt'),array['https://www.googleapis.com/auth/youtube.readonly']);
create table ct.yt as select version as v from studio.platform_google_youtube_connections where clerk_user_id='tr_member_a2';
select ct.eq('share the youtube profile connection', (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a2','google_youtube:estio:tr_member_a2',true)->>'shared'), 'true');
select ct.eq('youtube lookup', ct.locs('estio','google_youtube:estio:tr_member_a2',(select v from ct.yt)), 'trends-est-a');
select ct.err('a non-owner cannot share the youtube connection', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_admin_a','google_youtube:estio:tr_member_a2',true)$$, '42501', 'connection_not_owned');
-- Reconnecting YouTube (a new version) leaves the share stale; sharing again binds it.
update studio.platform_google_youtube_connections set version = gen_random_uuid() where clerk_user_id='tr_member_a2';
select ct.eq('youtube reconnect: the new version matches nothing', ct.locs('estio','google_youtube:estio:tr_member_a2',(select version from studio.platform_google_youtube_connections where clerk_user_id='tr_member_a2')), '');
select ct.eq('youtube re-share', (studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a2','google_youtube:estio:tr_member_a2',true)->>'changed'), 'true');
select ct.eq('youtube lookup after re-share', ct.locs('estio','google_youtube:estio:tr_member_a2',(select version from studio.platform_google_youtube_connections where clerk_user_id='tr_member_a2')), 'trends-est-a');
-- Clearing the YouTube connection with the existing command revokes the share (YouTube discovery behavior is unchanged).
select studio.platform_clear_youtube_connection('estio','tr_member_a2');
select ct.eq('youtube connection row removed', (select count(*)::text from studio.platform_google_youtube_connections where clerk_user_id='tr_member_a2'), '0');
select ct.eq('youtube share revoked by the disconnect', ct.active_shares('google_youtube:estio:tr_member_a2'), '0');
select ct.eq('the revoke hook ran for every Location', (select (location_id is null)::text||'|'||connection_ids[1] from ct.hook_log order by id desc limit 1), 'true|google_youtube:estio:tr_member_a2');
select ct.err('a youtube share needs a live connection', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a2','google_youtube:estio:tr_member_a2',true)$$, '55000', 'connection_not_active');

-- ---- 8. Clearing a Meta or TikTok connection revokes everything ------------------------------------------------------------------
select ct.eq('reconnect for the clear test', ct.connect('estio','tr_member_a','meta',40,array['instagram_professional','facebook_page'])::text, 'true');
select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',true);
select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_facebook:estio:tr_member_a',true);
select ct.eq('two active meta shares', (ct.active_shares('meta_instagram:estio:tr_member_a')::int + ct.active_shares('meta_facebook:estio:tr_member_a')::int)::text, '2');
-- A pending OAuth state for the same provider is removed too.
select studio.platform_trends_oauth('begin','estio','tr_member_a','meta',ct.h(2040),ct.h(40));
create table ct.before_clear as select ct.version('estio','tr_member_a','meta') as v;
select ct.eq('clear reports what it did', studio.platform_trends_clear_connection('estio','tr_member_a','meta')::text, '{"cleared": true, "sharesRevoked": 2}');
select ct.eq('status revoked', (select status from studio.platform_trends_connections where clerk_user_id='tr_member_a' and provider='meta'), 'revoked');
select ct.eq('ciphertext deleted', (select (access_cipher is null and refresh_cipher is null)::text from studio.platform_trends_connections where clerk_user_id='tr_member_a' and provider='meta'), 'true');
select ct.eq('scopes and accounts deleted', (select (cardinality(granted_scopes) = 0 and external_accounts = '[]'::jsonb and cardinality(account_types) = 0 and provider_user_id is null)::text from studio.platform_trends_connections where clerk_user_id='tr_member_a' and provider='meta'), 'true');
select ct.eq('version changed by the clear', (ct.version('estio','tr_member_a','meta') <> (select v from ct.before_clear))::text, 'true');
select ct.eq('no active meta shares', (ct.active_shares('meta_instagram:estio:tr_member_a')::int + ct.active_shares('meta_facebook:estio:tr_member_a')::int)::text, '0');
select ct.eq('the pending state is gone', (select count(*)::text from studio.platform_trends_oauth_states where clerk_user_id='tr_member_a' and provider='meta'), '0');
select ct.eq('the other provider is untouched', (select status from studio.platform_trends_connections where clerk_user_id='tr_member_a' and provider='tiktok'), 'active');
select ct.eq('the hook ran for both meta ids', (select array_length(connection_ids,1)::text||'|'||(location_id is null)::text from ct.hook_log order by id desc limit 1), '2|true');
select ct.eq('clear is idempotent', studio.platform_trends_clear_connection('estio','tr_member_a','meta')::text, '{"cleared": false, "sharesRevoked": 0}');
select ct.err('a revoked connection cannot be shared', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','meta_instagram:estio:tr_member_a',true)$$, '55000', 'connection_not_active');
select ct.err('a revoked row cannot hold ciphertext', $$update studio.platform_trends_connections set access_cipher = '{"x":1}'::jsonb where clerk_user_id='tr_member_a' and provider='meta'$$, '23514');
select ct.err('an active row needs ciphertext', $$update studio.platform_trends_connections set status='active', access_cipher = null where clerk_user_id='tr_member_a' and provider='meta'$$, '23514');
-- Reconnect after a revoke works and starts with no shares.
select ct.eq('reconnect after revoke', ct.connect('estio','tr_member_a','meta',41,array['instagram_professional'])::text, 'true');
select ct.eq('active again', (select status from studio.platform_trends_connections where clerk_user_id='tr_member_a' and provider='meta'), 'active');
select ct.eq('no shares after reconnect', ct.locs('estio','meta_instagram:estio:tr_member_a',ct.version('estio','tr_member_a','meta')), '');
select ct.err('clear needs a known provider', $$select studio.platform_trends_clear_connection('estio','tr_member_a','google')$$, '22023');
select ct.err('clear needs a valid app', $$select studio.platform_trends_clear_connection('other','tr_member_a','meta')$$, '22023');

-- ---- 9. Token upkeep keeps the version, and is fenced by it ------------------------------------------------------------------
create table ct.upkeep as select ct.version('estio','tr_member_a','tiktok') as v;
select ct.eq('refreshed tokens are stored under the same version', studio.platform_trends_store_refreshed('estio','tr_member_a','tiktok',(select v from ct.upkeep),ct.cipher('access2'),ct.cipher('refresh2'),now()+interval '1 day',now()+interval '300 days')::text, 'true');
select ct.eq('version unchanged by a refresh', (ct.version('estio','tr_member_a','tiktok') = (select v from ct.upkeep))::text, 'true');
select ct.eq('a refresh against a stale version is refused', studio.platform_trends_store_refreshed('estio','tr_member_a','tiktok',gen_random_uuid(),ct.cipher('x'),null,now(),null)::text, 'false');
select ct.err('a malformed refresh cipher', $$select studio.platform_trends_store_refreshed('estio','tr_member_a','tiktok',ct.version('estio','tr_member_a','tiktok'),'{"x":1}'::jsonb,null,now(),null)$$, '22023');
select ct.eq('a stale needs_reconnect mark is refused', studio.platform_trends_mark_needs_reconnect('estio','tr_member_a','tiktok',gen_random_uuid())::text, 'false');
select ct.eq('needs_reconnect', studio.platform_trends_mark_needs_reconnect('estio','tr_member_a','tiktok',(select v from ct.upkeep))::text, 'true');
select ct.eq('status needs_reconnect, version kept', (select status||'|'||(version = (select v from ct.upkeep))::text from studio.platform_trends_connections where clerk_user_id='tr_member_a' and provider='tiktok'), 'needs_reconnect|true');
select ct.eq('no refresh into a connection that needs a reconnect', studio.platform_trends_store_refreshed('estio','tr_member_a','tiktok',(select v from ct.upkeep),ct.cipher('x'),null,now(),null)::text, 'false');
select ct.err('a needs_reconnect connection cannot be shared', $$select studio.studio_trends_share_connection('trends-est-a','estio','tr_member_a','tiktok:estio:tr_member_a',true)$$, '55000', 'connection_not_active');

-- ---- 10. Profile deletion removes Meta and TikTok connections and their shares (real deletion command) ---------------------------------
select public.test_member('trends-est-b','user_tr_conn_del','member');
select ct.eq('user_tr_conn_del connects', ct.connect('estio','user_tr_conn_del','meta',50,array['instagram_professional'])::text, 'true');
select ct.eq('user_tr_conn_del tiktok', ct.connect('estio','user_tr_conn_del','tiktok',51,array['tiktok_user'])::text, 'true');
select studio.studio_trends_share_connection('trends-est-b','estio','user_tr_conn_del','meta_instagram:estio:user_tr_conn_del',true);
select studio.studio_trends_share_connection('trends-est-b','estio','user_tr_conn_del','tiktok:estio:user_tr_conn_del',true);
insert into studio.platform_google_youtube_connections(app, clerk_user_id, client_id, refresh_cipher, granted_scopes)
  values ('estio','user_tr_conn_del','client-1',ct.cipher('yt'),array['https://www.googleapis.com/auth/youtube.readonly']);
select studio.studio_trends_share_connection('trends-est-b','estio','user_tr_conn_del','google_youtube:estio:user_tr_conn_del',true);
select ct.eq('three active shares', (ct.active_shares('meta_instagram:estio:user_tr_conn_del')::int + ct.active_shares('tiktok:estio:user_tr_conn_del')::int + ct.active_shares('google_youtube:estio:user_tr_conn_del')::int)::text, '3');
select studio.platform_delete_profile('estio','user_tr_conn_del','evt-trends-conn-1',now(),repeat('c',64));
select ct.eq('deleted profile: no active shares', (ct.active_shares('meta_instagram:estio:user_tr_conn_del')::int + ct.active_shares('tiktok:estio:user_tr_conn_del')::int + ct.active_shares('google_youtube:estio:user_tr_conn_del')::int)::text, '0');
select ct.eq('deleted profile: connections revoked', (select string_agg(status, ',' order by provider) from studio.platform_trends_connections where clerk_user_id='user_tr_conn_del'), 'revoked,revoked');
select ct.eq('deleted profile: no ciphertext left', (select count(*)::text from studio.platform_trends_connections where clerk_user_id='user_tr_conn_del' and (access_cipher is not null or refresh_cipher is not null)), '0');
select ct.eq('deleted profile cannot begin an OAuth state', studio.platform_trends_oauth('begin','estio','user_tr_conn_del','meta',ct.h(2050),ct.h(52))::text, 'false');
select ct.err('deleted profile cannot be written directly', $$insert into studio.platform_trends_connections(app, clerk_user_id, provider, client_id, access_cipher)
  values ('estio','user_tr_conn_del','meta','c','{"ciphertext":"a","iv":"b","authTag":"c","keyId":"v1"}'::jsonb) on conflict (app, clerk_user_id, provider) do update set status = 'active', access_cipher = excluded.access_cipher$$, '42501');
-- Sharing with a deleted profile is refused (membership check includes the profile).
select ct.err('deleted profile cannot share', $$select studio.studio_trends_share_connection('trends-est-b','estio','user_tr_conn_del','meta_instagram:estio:user_tr_conn_del',true)$$, '42501');

-- ---- 11. Location delete cascades shares; nothing was created outside the connection tables --------------------------------
select public.test_location('trends-conn-tmp','estio','Temp');
select public.test_member('trends-conn-tmp','tr_member_a','member');
select studio.studio_trends_share_connection('trends-conn-tmp','estio','tr_member_a','tiktok:estio:tr_member_a',false);
select ct.eq('connect to share with the temp Location', ct.connect('estio','tr_member_a2','tiktok',60,array['tiktok_user'])::text, 'true');
select public.test_member('trends-conn-tmp','tr_member_a2','member');
select studio.studio_trends_share_connection('trends-conn-tmp','estio','tr_member_a2','tiktok:estio:tr_member_a2',true);
select ct.eq('a share on the temp Location', (select count(*)::text from studio.studio_trends_connection_shares where location_id='trends-conn-tmp'), '1');
delete from public."_LocationToUser" where "A" = 'trends-conn-tmp';
delete from public."UserLocationRole" where "locationId" = 'trends-conn-tmp';
delete from public."Location" where id = 'trends-conn-tmp';
select ct.eq('deleting the Location removes its shares', (select count(*)::text from studio.studio_trends_connection_shares where location_id='trends-conn-tmp'), '0');

select ct.eq('no records, jobs, job events or notices were created', ct.counts()::text, (select counts::text from ct.baseline));

-- ---- 12. Privileges ------------------------------------------------------------------------------------------------------------
select ct.eq('no public function execute', (select count(*)::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='studio' and (p.proname like 'platform\_trends\_%' or p.proname like 'studio\_trends\_%connection%' or p.proname in ('studio_trends_valid_cipher','studio_trends_parse_connection_id','studio_trends_youtube_connection_removed','studio_trends_profile_deleted'))
    and has_function_privilege('public', p.oid, 'EXECUTE')), '0');
select ct.eq('no legacy role holds a table privilege', (select count(*)::text from information_schema.role_table_grants
  where table_schema='studio' and table_name in ('platform_trends_connections','platform_trends_oauth_states','studio_trends_connection_shares')
    and grantee in ('anon','authenticated','service_role','PUBLIC')), '0');

select 'Studio Trends connections SQL assertions passed' as result;
