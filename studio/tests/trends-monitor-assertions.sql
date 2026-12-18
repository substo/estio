-- Studio Trends phase 3 monitoring: real SQL assertions. Every check raises on failure (psql runs with ON_ERROR_STOP).
-- Run after every Studio migration through 20261219297000_studio_trends_monitoring, crm-fixture-writes.sql and trends-monitor-fixture.sql.
-- No network, no providers, no production data. Ciphertexts below are inert test strings, not secrets.
create schema mt;

create function mt.eq(p_label text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'ASSERT FAILED [%]: got <%> want <%>', p_label, p_got, p_want; end if;
end $$;

-- Runs p_sql and requires it to fail with p_state (and optionally the message and the JSON in DETAIL).
create function mt.err(p_label text, p_sql text, p_state text, p_msg text default null, p_detail jsonb default null) returns void
language plpgsql as $$
declare v_state text; v_msg text; v_detail text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
    if v_state <> p_state then raise exception 'ASSERT FAILED [%]: SQLSTATE % (%), want %', p_label, v_state, v_msg, p_state; end if;
    if p_msg is not null and v_msg <> p_msg then raise exception 'ASSERT FAILED [%]: message <%> want <%>', p_label, v_msg, p_msg; end if;
    if p_detail is not null and v_detail::jsonb is distinct from p_detail then raise exception 'ASSERT FAILED [%]: detail <%> want <%>', p_label, v_detail, p_detail; end if;
    return;
  end;
  raise exception 'ASSERT FAILED [%]: no error, want SQLSTATE %', p_label, p_state;
end $$;

-- What no monitoring function may touch: Library records, any job that is not a Trends job, and notices.
create function mt.counts() returns jsonb language sql as $$
  select jsonb_build_object('records',(select count(*) from studio.studio_records),
    'other_jobs',(select count(*) from studio.studio_jobs where kind <> 'studio.trends_monitor'),
    'other_job_events',(select count(*) from studio.studio_job_events e join studio.studio_jobs j on j.id=e.job_id where j.kind <> 'studio.trends_monitor'),
    'notices',(select count(*) from public."UserNotification"))
$$;
create table mt.baseline as select mt.counts() as counts;

-- Runs one action (an SQL expression returning something), checks no record, other job or notice changed; returns the result as jsonb.
create function mt.act(p_label text, p_expr text) returns jsonb language plpgsql as $$
declare v_before jsonb:=mt.counts(); v_out jsonb;
begin
  execute 'select to_jsonb(' || p_expr || ')' into v_out;
  perform mt.eq(p_label||' outside effects', mt.counts()::text, v_before::text);
  return v_out;
end $$;

create table mt.mon (name text primary key, location_id text not null, id uuid not null);
create function mt.id(p_name text) returns uuid language sql as $$ select id from mt.mon where name=p_name $$;
create function mt.loc(p_name text) returns text language sql as $$ select location_id from mt.mon where name=p_name $$;
create function mt.version(p_name text) returns bigint language sql as $$ select version from studio.studio_trends_monitors where id=mt.id(p_name) $$;
create function mt.status(p_name text) returns text language sql as $$ select status from studio.studio_trends_monitors where id=mt.id(p_name) $$;
create function mt.reason(p_name text) returns text language sql as $$ select status_reason from studio.studio_trends_monitors where id=mt.id(p_name) $$;
create function mt.m(p_name text) returns studio.studio_trends_monitors language sql as $$ select * from studio.studio_trends_monitors where id=mt.id(p_name) $$;

create function mt.uc(n int) returns text language sql immutable as $$ select 'UC'||lpad(n::text,22,'x') $$;
create function mt.ch(n int) returns uuid language sql immutable as $$ select ('b0000000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid $$;
create function mt.cch(n int) returns uuid language sql immutable as $$ select ('b0000000-0000-4000-8000-0000000003'||lpad(n::text,2,'0'))::uuid $$;

-- Create a draft YouTube monitor on channel record n of Estio A and remember it.
create function mt.save_yt(p_name text, n int, p_user text default 'mn_admin_a', p_scope text default 'rival_public', p_conn text default null,
  p_fields text[] default array['title','views','likes'], p_cad int default 60, p_budget int default 100) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  r := studio.studio_trends_monitor_save('mon-est-a','estio',p_user,null,null,mt.ch(n),'youtube','youtube_channel',p_scope,mt.uc(n),p_conn,p_fields,null,null,null,p_cad,p_budget);
  insert into mt.mon values (p_name,'mon-est-a',(r->>'monitorId')::uuid);
  return r;
end $$;

create function mt.cipher(p text default 'a') returns jsonb language sql immutable as
  $$ select jsonb_build_object('ciphertext', encode(convert_to('cipher-'||p,'UTF8'),'base64'), 'iv', 'aXY=', 'authTag', 'dGFn', 'keyId', 'v1') $$;
create function mt.h(n int) returns text language sql immutable as $$ select lpad(to_hex(n), 64, '0') $$;
-- Connect a Meta or TikTok account through the real begin / consume / commit sequence.
create function mt.connect(p_user text, p_provider text, p_n int, p_types text[]) returns boolean language plpgsql as $$
begin
  perform studio.platform_trends_oauth('begin','estio',p_user,p_provider,mt.h(1000+p_n),mt.h(p_n));
  perform studio.platform_trends_oauth('consume','estio',p_user,p_provider,mt.h(1000+p_n),mt.h(p_n));
  return studio.platform_trends_oauth('commit','estio',p_user,p_provider,mt.h(1000+p_n),mt.h(p_n),'client-1',mt.cipher('access'),
    case when p_provider='tiktok' then mt.cipher('refresh') end,
    case when p_provider='meta' then array['instagram_basic','pages_show_list','pages_read_engagement'] else array['user.info.basic','video.list'] end,
    case when p_provider='tiktok' then array['display_api'] else array[]::text[] end, p_types,
    '[{"platform":"instagram","id":"17841400000000000","name":"fixture"}]'::jsonb,'provider-user',now()+interval '60 days',
    case when p_provider='tiktok' then now()+interval '365 days' end);
end $$;
create function mt.cv(p_id text) returns uuid language sql as $$ select studio.studio_trends_connection_version('estio',p_id) $$;

-- Start a remembered monitor with the evidence the TypeScript grant would hold. The connection version is the current one unless given.
create function mt.start(p_name text, p_user text default 'mn_admin_a', p_version uuid default null) returns jsonb language plpgsql as $$
declare m studio.studio_trends_monitors:=mt.m(p_name);
begin
  return studio.studio_trends_monitor_start(m.location_id,m.app,p_user,m.id,m.version,
    case when m.connection_id is null then null else coalesce(p_version, mt.cv(m.connection_id)) end,
    array['t.evidence.'||m.platform],array['monitor.schedule','post.read_public_metrics']);
end $$;

create function mt.caps(p_conn int default 1000, p_loc int default 1000, p_calls int default 2, p_app int default 100000) returns jsonb language sql as $$
  select jsonb_build_object('callsPerRun',p_calls,'connectionDaily',p_conn,'locationDaily',jsonb_build_object('google',p_loc,'meta',p_loc,'tiktok',p_loc),
    'appDaily',jsonb_build_object('google',p_app,'meta',p_app,'tiktok',p_app),'youtubeProjectDaily',100000) $$;
-- Claim for one Location only is not possible by design; tests claim everything due and pick their own rows.
create function mt.claim(p_now timestamptz default now(), p_limit int default 50, p_caps jsonb default null) returns jsonb language sql as $$
  select studio.studio_trends_claim_due_monitors(p_now,p_limit,coalesce(p_caps,mt.caps())) $$;
create function mt.claimed(p_claim jsonb, p_name text) returns jsonb language sql as $$
  select x from jsonb_array_elements(p_claim->'claimed') x where (x->>'monitor_id')::uuid=mt.id(p_name) $$;
create function mt.run_of(p_name text) returns uuid language sql as $$
  select id from studio.studio_trends_monitor_runs where monitor_id=mt.id(p_name) and status in ('queued','running') $$;
create function mt.last_run(p_name text) returns uuid language sql as $$
  select id from studio.studio_trends_monitor_runs where monitor_id=mt.id(p_name) order by created_at desc, id desc limit 1 $$;

-- Worker leases: lease the Trends job of a run through the real queue function. Remembered per run.
create table mt.leases (run_id uuid primary key, job_id uuid not null, worker text not null, token uuid not null);
create function mt.lease(p_run uuid) returns mt.leases language plpgsql as $$
declare l mt.leases; j studio.studio_jobs; v_job uuid;
begin
  select * into l from mt.leases where run_id=p_run;
  if found then return l; end if;
  select job_id into v_job from studio.studio_trends_monitor_runs where id=p_run;
  for j in select * from studio.studio_claim_jobs('mt-worker',50,600) loop
    if j.kind='studio.trends_monitor' then
      insert into mt.leases select (j.payload->>'runId')::uuid, j.id, j.lease_owner, j.lease_token on conflict do nothing;
    end if;
  end loop;
  select * into l from mt.leases where run_id=p_run;
  if not found then raise exception 'no lease for run %', p_run; end if;
  return l;
end $$;
create function mt.begin_run(p_run uuid) returns jsonb language plpgsql as $$
declare l mt.leases:=mt.lease(p_run); loc text;
begin
  select location_id into loc from studio.studio_trends_monitor_runs where id=p_run;
  return studio.studio_trends_begin_run(loc,p_run,l.job_id,l.worker,l.token);
end $$;
create function mt.post(p_ext text, p_published timestamptz, p_vis text default 'visible', p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('externalId',p_ext,'canonicalUrl','https://www.youtube.com/watch?v='||p_ext,'format','unknown','author','Fixture channel',
    'authorExternalId','UCauthor','publishedAt',p_published,'visibility',p_vis,'deleteBy',now()+interval '30 days','evidenceId','t.evidence.youtube') || p_extra $$;
create function mt.ob(p_ext text, p_metric text, p_value numeric, p_state text default 'observed', p_at timestamptz default now(), p_delete_by timestamptz default null)
returns jsonb language sql as $$
  select jsonb_build_object('externalId',p_ext,'metric',p_metric,'value',p_value,'state',p_state,'precision','exact','definition','public '||p_metric||' count',
    'observedAt',p_at,'deleteBy',coalesce(p_delete_by,now()+interval '30 days'),'evidenceId','t.evidence.youtube') $$;
-- Commit a page for a run with the cursor version read from the monitor's cursor row (or p_cv).
create function mt.commit(p_run uuid, p_posts jsonb default '[]', p_obs jsonb default '[]', p_cursor text default null, p_calls int default 1, p_meta jsonb default null, p_cv bigint default null)
returns jsonb language plpgsql as $$
declare l mt.leases:=mt.lease(p_run); r studio.studio_trends_monitor_runs; v bigint;
begin
  select * into r from studio.studio_trends_monitor_runs where id=p_run;
  select version into v from studio.studio_trends_monitor_cursors where location_id=r.location_id and monitor_id=r.monitor_id;
  return studio.studio_trends_commit_page(r.location_id,p_run,l.job_id,l.worker,l.token,coalesce(p_cv,v),p_cursor,p_posts,p_obs,p_calls,p_meta);
end $$;
-- Finish the queue side of a run the way the worker does.
create function mt.complete(p_run uuid) returns boolean language plpgsql as $$
declare l mt.leases:=mt.lease(p_run);
begin return studio.studio_complete_job(l.job_id,l.worker,l.token,'{}'::jsonb); end $$;
-- One full cycle: claim this monitor, begin, commit the given page, complete the job. Returns the commit result.
create function mt.cycle(p_name text, p_posts jsonb default '[]', p_obs jsonb default '[]', p_cursor text default null, p_now timestamptz default now()) returns jsonb language plpgsql as $$
declare c jsonb; run uuid; res jsonb;
begin
  c := mt.claim(p_now);
  if mt.claimed(c,p_name) is null then raise exception 'monitor % was not claimed: %', p_name, c; end if;
  run := (mt.claimed(c,p_name)->>'run_id')::uuid;
  perform mt.begin_run(run);
  res := mt.commit(run,p_posts,p_obs,p_cursor);
  perform mt.complete(run);
  return res;
end $$;
-- Simulate the passage of time: everything relative moves into the past by p_by. Only call with no run in progress.
create function mt.shift(p_by interval) returns void language plpgsql as $$
begin
  update studio.studio_trends_contenders set published_at=published_at-p_by, display_delete_by=display_delete_by-p_by, monitor_delete_by=monitor_delete_by-p_by,
    deleted_at_provider=deleted_at_provider-p_by where provenance='scheduled_monitor' or published_at is not null;
  update studio.studio_trends_observation_plan set due_at=due_at-p_by, window_end=window_end-p_by;
  update studio.studio_trends_observations set observed_at=observed_at-p_by, published_at=published_at-p_by, delete_by=delete_by-p_by;
  update studio.studio_trends_monitors set next_run_at=next_run_at-p_by, backoff_until=backoff_until-p_by, last_success_at=last_success_at-p_by, budget_hold_until=budget_hold_until-p_by;
  update studio.studio_trends_monitor_runs set created_at=created_at-p_by, started_at=started_at-p_by, finished_at=finished_at-p_by;
end $$;
create function mt.jobs() returns int language sql as $$ select count(*)::int from studio.studio_jobs where kind='studio.trends_monitor' $$;

-- ---- 1. Denial matrix: every command denies before anything else happens -------------------------------------------------------------------
-- Trends is still off for every Location here: the membership answer comes first, so outsiders learn nothing about the switch.
do $$
declare v_p record; v_f text; v_n int:=0; v_calls text[];
begin
  delete from public."UserLocationRole" where "userId"='estio:mn_removed' and "locationId"='mon-est-a';
  for v_p in select * from (values
    ('other Location, admin of another','mon-est-a','estio','mn_admin_b'),
    ('other Location, member of another','mon-est-b','estio','mn_member_a'),
    ('unknown Location','mon-nowhere','estio','mn_admin_a'),
    ('Substo user on an Estio Location','mon-est-a','estio','mn_sub_admin'),
    ('Estio user presenting the Substo realm','mon-est-a','substo','mn_admin_a'),
    ('Estio user on a Substo Location','mon-sub-a','estio','mn_admin_a'),
    ('Substo user on a Substo Location as Estio','mon-sub-a','estio','mn_sub_admin'),
    ('same Clerk id, Estio realm on a Substo Location','mon-sub-a','estio','mn_dual'),
    ('same Clerk id, Substo realm on an Estio Location','mon-est-a','substo','mn_dual'),
    ('platform admin with no membership (Estio)','mon-est-a','estio','mn_platform'),
    ('platform admin with no membership (Substo)','mon-sub-a','substo','mn_platform'),
    ('removed admin','mon-est-a','estio','mn_removed')) as t(label,loc,app,usr)
  loop
    v_calls:=array[
      format('select studio.studio_trends_monitor_save(%L,%L,%L,null,null,gen_random_uuid(),''youtube'',''youtube_channel'',''rival_public'',%L,null,null,null,null,null,60,100)',v_p.loc,v_p.app,v_p.usr,mt.uc(1)),
      format('select studio.studio_trends_monitor_start(%L,%L,%L,gen_random_uuid(),1,null,array[''e''],array[''o''])',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_monitor_pause(%L,%L,%L,gen_random_uuid(),1)',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_monitor_resume(%L,%L,%L,gen_random_uuid(),1)',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_monitor_revoke(%L,%L,%L,gen_random_uuid(),1)',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_monitor_refresh(%L,%L,%L,gen_random_uuid())',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_monitor_list(%L,%L,%L,null)',v_p.loc,v_p.app,v_p.usr),
      format('select * from studio.studio_trends_observation_series(%L,%L,%L,''{}'',now())',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_set_preferences(%L,%L,%L,array[]::text[],array[]::text[],array[]::text[],1)',v_p.loc,v_p.app,v_p.usr)];
    foreach v_f in array v_calls loop
      perform mt.err(v_p.label||' :: '||left(v_f,48), v_f, '42501'); v_n:=v_n+1;
    end loop;
  end loop;
  perform mt.err('invalid app','select studio.studio_trends_monitor_list(''mon-est-a'',''other'',''mn_admin_a'',null)','22023');
  perform mt.err('empty user','select studio.studio_trends_monitor_pause(''mon-est-a'',''estio'','' '',gen_random_uuid(),1)','22023');
  perform mt.err('null user','select studio.studio_trends_monitor_list(''mon-est-a'',''estio'',null,null)','22023');
  perform mt.eq('nothing written by denied calls',((select count(*) from studio.studio_trends_monitors)+(select count(*) from studio.studio_trends_monitor_consents)
    +(select count(*) from studio.studio_trends_monitor_runs)+(select count(*) from studio.studio_trends_observations))::text,'0');
  raise notice 'denial matrix: % calls denied', v_n;
end $$;

-- ---- 2. Admin versus member, and the Location switch ---------------------------------------------------------------------------------------------
select studio.studio_trends_set_enabled('mon-est-a','estio','mn_admin_a',true,0);
select studio.studio_trends_set_enabled('mon-sub-a','substo','mn_sub_admin',true,0);
select studio.studio_trends_set_enabled('mon-est-b','estio','mn_admin_b',true,0);
select studio.studio_trends_set_enabled('mon-est-b','estio','mn_admin_b',false,1);
do $$
begin
  perform mt.err('save while disabled',format($q$select studio.studio_trends_monitor_save('mon-est-b','estio','mn_admin_b',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,'b0000000-0000-4000-8000-000000000101',mt.uc(101)),'55000','trends_disabled');
  perform mt.err('start while disabled',$q$select studio.studio_trends_monitor_start('mon-est-b','estio','mn_admin_b',gen_random_uuid(),1,null,array['e'],array['o'])$q$,'55000','trends_disabled');
  perform mt.err('resume while disabled',$q$select studio.studio_trends_monitor_resume('mon-est-b','estio','mn_admin_b',gen_random_uuid(),1)$q$,'55000','trends_disabled');
  perform mt.err('refresh while disabled',$q$select studio.studio_trends_monitor_refresh('mon-est-b','estio','mn_admin_b',gen_random_uuid())$q$,'55000','trends_disabled');
  perform mt.err('preferences while disabled',$q$select studio.studio_trends_set_preferences('mon-est-b','estio','mn_admin_b',array[]::text[],array[]::text[],array[]::text[],2)$q$,'55000','trends_disabled');
  perform mt.err('series while disabled',$q$select * from studio.studio_trends_observation_series('mon-est-b','estio','mn_member_b','{}',now())$q$,'55000','trends_disabled');
  -- Pause and revoke are not blocked by the switch: they reach the monitor lookup.
  perform mt.err('pause while disabled reaches the lookup',$q$select studio.studio_trends_monitor_pause('mon-est-b','estio','mn_admin_b',gen_random_uuid(),null)$q$,'P0002','monitor_not_found');
  perform mt.err('revoke while disabled reaches the lookup',$q$select studio.studio_trends_monitor_revoke('mon-est-b','estio','mn_admin_b',gen_random_uuid(),null)$q$,'P0002','monitor_not_found');
  perform mt.eq('a member may list while disabled',studio.studio_trends_monitor_list('mon-est-b','estio','mn_member_b',null)::text,'[]');
  -- A member is denied every admin command.
  perform mt.err('member save',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_member_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,mt.ch(1),mt.uc(1)),'42501','admin_required');
  perform mt.err('member start',$q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_member_a',gen_random_uuid(),1,null,array['e'],array['o'])$q$,'42501','admin_required');
  perform mt.err('member pause',$q$select studio.studio_trends_monitor_pause('mon-est-a','estio','mn_member_a',gen_random_uuid(),1)$q$,'42501','admin_required');
  perform mt.err('member resume',$q$select studio.studio_trends_monitor_resume('mon-est-a','estio','mn_member_a',gen_random_uuid(),1)$q$,'42501','admin_required');
  perform mt.err('member revoke',$q$select studio.studio_trends_monitor_revoke('mon-est-a','estio','mn_member_a',gen_random_uuid(),1)$q$,'42501','admin_required');
  perform mt.err('member refresh',$q$select studio.studio_trends_monitor_refresh('mon-est-a','estio','mn_member_a',gen_random_uuid())$q$,'42501','admin_required');
  perform mt.err('member preferences',$q$select studio.studio_trends_set_preferences('mon-est-a','estio','mn_member_a',array[]::text[],array[]::text[],array[]::text[],1)$q$,'42501','admin_required');
  perform mt.eq('a member may list',studio.studio_trends_monitor_list('mon-est-a','estio','mn_member_a',null)::text,'[]');
  perform mt.eq('a member may read the series',(select count(*) from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{}',now()))::text,'0');
end $$;

-- ---- 3. Preferences are Location defaults for new monitors ---------------------------------------------------------------------------------------
select mt.eq('preferences', (studio.studio_trends_set_preferences('mon-est-a','estio','mn_admin_a',array['en','el'],array['Paphos'],array['rentals','buyer costs'],1)->>'version'), '2');
select mt.err('preferences stale version',$$select studio.studio_trends_set_preferences('mon-est-a','estio','mn_admin_a',array['en'],array[]::text[],array[]::text[],1)$$,'40001');
select mt.err('preferences bad language',$$select studio.studio_trends_set_preferences('mon-est-a','estio','mn_admin_a',array['EN'],array[]::text[],array[]::text[],2)$$,'22023');
select mt.err('preferences too many',$$select studio.studio_trends_set_preferences('mon-est-a','estio','mn_admin_a',array[]::text[],array(select 'm'||g from generate_series(1,21) g),array[]::text[],2)$$,'22023');

-- ---- 4. Save: validation, defaults, uniqueness, versions -----------------------------------------------------------------------------------------
do $$
declare r jsonb; m studio.studio_trends_monitors;
begin
  r := mt.act('create draft', $e$mt.save_yt('yt1',1)$e$);
  perform mt.eq('draft status', r->>'status', 'draft');
  perform mt.eq('draft version', r->>'version', '1');
  perform mt.eq('draft has no consent', r->>'consentVersion', '0');
  m := mt.m('yt1');
  perform mt.eq('languages default from the Location', m.languages::text, '{en,el}');
  perform mt.eq('markets default from the Location', m.markets::text, '{Paphos}');
  perform mt.eq('topics default from the Location', m.topics::text, '{rentals,"buyer costs"}');
  perform mt.eq('a draft is not scheduled', coalesce(m.next_run_at::text,'none'), 'none');
  perform mt.eq('route is fixed', m.route, 'api_hosted');
  -- Watching a channel and saving a monitor are not consent.
  perform mt.eq('no consent exists for a draft', (select count(*) from studio.studio_trends_monitor_consents where monitor_id=m.id)::text, '0');
  perform mt.eq('no cursor exists for a draft', (select count(*) from studio.studio_trends_monitor_cursors where monitor_id=m.id)::text, '0');
  -- The same account again, same scope: one live monitor per account and scope.
  perform mt.err('duplicate account',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a2',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,mt.ch(2),mt.uc(1)),'23505','monitor_exists');
  -- Another scope of the same account is a separate monitor.
  perform mt.act('own scope of the same account', $e$mt.save_yt('yt1_own',1,'mn_admin_a','own_account')$e$);
  -- Invalid input.
  perform mt.err('bad youtube id',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public','UCshort',null,null,null,null,null,60,100)$q$,mt.ch(3)),'22023','invalid_monitor');
  perform mt.err('bad instagram name',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'instagram','instagram_professional','rival_public','not a name',null,null,null,null,null,60,100)$q$,mt.ch(3)),'22023','invalid_monitor');
  perform mt.err('bad facebook id',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'facebook','facebook_page','rival_public','somename',null,null,null,null,null,60,100)$q$,mt.ch(3)),'22023','invalid_monitor');
  perform mt.err('bad tiktok id',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'tiktok','tiktok_user','own_account','ab',null,null,null,null,null,60,100)$q$,mt.ch(3)),'22023','invalid_monitor');
  perform mt.err('account type must match the platform',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','facebook_page','rival_public',%L,null,null,null,null,null,60,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('personal accounts have no monitor',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'instagram','instagram_personal','rival_public','someone',null,null,null,null,null,60,100)$q$,mt.ch(3)),'22023','invalid_monitor');
  perform mt.err('bad scope',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','private',%L,null,null,null,null,null,60,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('cadence below the floor',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,59,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('cadence above the ceiling',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,1441,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('budget zero',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,0)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('budget too high',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,10001)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('bad language',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,array['EN'],null,null,60,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('bad field name',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,array['Bad Field'],null,null,null,60,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('connection of another platform',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,'meta_instagram:estio:mn_admin_a',null,null,null,null,60,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('connection of another app',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,'google_youtube:substo:mn_admin_a',null,null,null,null,60,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('connection id is malformed',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,'not-a-connection',null,null,null,null,60,100)$q$,mt.ch(3),mt.uc(3)),'22023','invalid_monitor');
  perform mt.err('channel record missing',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,gen_random_uuid(),'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,mt.uc(3)),'22023','channel_not_found');
  perform mt.err('channel record of another Location',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,'b0000000-0000-4000-8000-000000000101','youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,mt.uc(3)),'22023','channel_not_found');
  update studio.studio_records set deleted_at=now() where location_id='mon-est-a' and id=mt.ch(12);
  perform mt.err('binned channel record',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,mt.ch(12),mt.uc(12)),'22023','channel_not_found');
  update studio.studio_records set deleted_at=null where location_id='mon-est-a' and id=mt.ch(12);
  perform mt.eq('refused saves wrote nothing', (select count(*) from studio.studio_trends_monitors where location_id='mon-est-a')::text, '2');
end $$;

-- Update: optimistic version, and nothing changes on a stale call.
do $$
declare r jsonb; m studio.studio_trends_monitors:=mt.m('yt1');
begin
  perform mt.err('stale version',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',%L,5,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,m.id,mt.ch(1),mt.uc(1)),'40001',null,
    jsonb_build_object('status','draft','version',1));
  r := mt.act('update draft',format($e$studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a2',%L,1,%L,'youtube','youtube_channel','rival_public',%L,null,array['title','views','likes','comments'],null,null,null,120,200)$e$,m.id,mt.ch(1),mt.uc(1)));
  perform mt.eq('update bumps the version', r->>'version', '2');
  m := mt.m('yt1');
  perform mt.eq('update keeps the languages (null keeps)', m.languages::text, '{en,el}');
  perform mt.eq('update stores the fields', m.fields::text, '{title,views,likes,comments}');
  perform mt.eq('update stores cadence and budget', m.cadence_minutes||'/'||m.daily_call_budget, '120/200');
  perform mt.err('missing monitor',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',gen_random_uuid(),1,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,mt.ch(1),mt.uc(1)),'P0002','monitor_not_found');
  -- A monitor id of another Location is not found, not leaked.
  perform mt.err('monitor of another Location',format($q$select studio.studio_trends_monitor_pause('mon-est-b','estio','mn_admin_b',%L,null)$q$,m.id),'P0002','monitor_not_found');
  perform mt.err('pause of a draft',format($q$select studio.studio_trends_monitor_pause('mon-est-a','estio','mn_admin_a',%L,null)$q$,m.id),'55000','monitor_not_active');
  perform mt.err('resume of a draft',format($q$select studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a',%L,null)$q$,m.id),'55000','monitor_not_paused');
  perform mt.err('refresh of a draft',format($q$select studio.studio_trends_monitor_refresh('mon-est-a','estio','mn_admin_a',%L)$q$,m.id),'55000','monitor_not_active');
end $$;

-- ---- 5. Consent: start, versions, append-only ---------------------------------------------------------------------------------------------------
do $$
declare m studio.studio_trends_monitors:=mt.m('yt1'); r jsonb;
begin
  perform mt.err('start without evidence',format($q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_admin_a',%L,%s,null,array[]::text[],array['o'])$q$,m.id,m.version),'22023','invalid_start');
  perform mt.err('start without operations',format($q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_admin_a',%L,%s,null,array['e'],array[]::text[])$q$,m.id,m.version),'22023','invalid_start');
  perform mt.err('start with a stale version',format($q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_admin_a',%L,1,null,array['e'],array['o'])$q$,m.id),'40001');
  perform mt.err('start with a connection version but no connection',format($q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_admin_a',%L,%s,gen_random_uuid(),array['e'],array['o'])$q$,m.id,m.version),'22023','invalid_start');
  perform mt.eq('refused starts leave it a draft', mt.status('yt1'), 'draft');
  perform mt.eq('refused starts create no consent', (select count(*) from studio.studio_trends_monitor_consents)::text, '0');
  r := mt.act('start', $e$mt.start('yt1')$e$);
  perform mt.eq('started', r->>'status', 'active');
  perform mt.eq('first consent version', r->>'consentVersion', '1');
  m := mt.m('yt1');
  perform mt.eq('started by the admin', m.started_by, 'mn_admin_a');
  perform mt.eq('due now', (m.next_run_at <= now())::text, 'true');
  perform mt.eq('cursor row exists after start', (select version::text||coalesce(cursor,'~') from studio.studio_trends_monitor_cursors where monitor_id=m.id), '1~');
  perform mt.eq('consent stores the evidence, fields and budget', (select evidence_ids::text||fields::text||daily_call_budget from studio.studio_trends_monitor_consents where monitor_id=m.id and version=1),
    '{t.evidence.youtube}{title,views,likes,comments}200');
  -- Starting an active monitor changes nothing.
  r := mt.start('yt1');
  perform mt.eq('start of an active monitor is a no-op', r->>'changed', 'false');
  perform mt.eq('no second consent', (select count(*) from studio.studio_trends_monitor_consents where monitor_id=m.id)::text, '1');
  perform mt.err('editing an active monitor',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',%L,%s,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,60,100)$q$,m.id,m.version,mt.ch(1),mt.uc(1)),'55000','monitor_active');
  -- A second admin may pause. Pause, then resume with the same consent.
  r := mt.act('pause by another admin', format($e$studio.studio_trends_monitor_pause('mon-est-a','estio','mn_admin_a2',%L,%s)$e$,m.id,m.version));
  perform mt.eq('paused', r->>'status', 'paused');
  perform mt.eq('pause reason', mt.reason('yt1'), 'paused_by_admin');
  perform mt.eq('pause again is a no-op', studio.studio_trends_monitor_pause('mon-est-a','estio','mn_admin_a2',m.id,null)->>'changed', 'false');
  r := mt.act('resume', format($e$studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a',%L,null)$e$,m.id));
  perform mt.eq('resumed', r->>'status', 'active');
  perform mt.eq('resume keeps the consent version', r->>'consentVersion', '1');
  perform mt.eq('no consent created by resume', (select count(*) from studio.studio_trends_monitor_consents where monitor_id=m.id)::text, '1');
  perform mt.eq('resume of an active monitor is a no-op', studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a',m.id,null)->>'changed', 'false');
  -- A change while paused needs a new consent.
  perform studio.studio_trends_monitor_pause('mon-est-a','estio','mn_admin_a',m.id,null);
  perform studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',m.id,mt.version('yt1'),mt.ch(1),'youtube','youtube_channel','rival_public',mt.uc(1),null,array['title','views'],null,null,null,120,200);
  perform mt.err('resume after a field change',format($q$select studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a',%L,null)$q$,m.id),'55000','consent_required');
  perform mt.err('identity cannot change after the first start',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',%L,%s,%L,'youtube','youtube_channel','rival_public',%L,null,null,null,null,null,120,200)$q$,m.id,mt.version('yt1'),mt.ch(1),mt.uc(7)),'22023','identity_immutable');
  r := mt.act('start again',$e$mt.start('yt1','mn_admin_a2')$e$);
  perform mt.eq('second consent version', r->>'consentVersion', '2');
  perform mt.eq('started by the second admin', (mt.m('yt1')).started_by, 'mn_admin_a2');
  perform mt.eq('both versions are kept', (select string_agg(version::text||':'||granted_by||':'||fields::text,'|' order by version) from studio.studio_trends_monitor_consents where monitor_id=m.id),
    '1:mn_admin_a:{title,views,likes,comments}|2:mn_admin_a2:{title,views}');
  -- Consent rows are append-only.
  perform mt.err('consent fields cannot change',format($q$update studio.studio_trends_monitor_consents set fields=array['x'] where monitor_id=%L and version=1$q$,m.id),'55000');
  perform mt.err('consent grantor cannot change',format($q$update studio.studio_trends_monitor_consents set granted_by='someone' where monitor_id=%L and version=2$q$,m.id),'55000');
end $$;

-- Helpers for the worker sections.
-- Make one monitor due and push every other active monitor a day away, so a claim picks only it.
create function mt.due(p_name text) returns void language plpgsql as $$
begin
  update studio.studio_trends_monitors set next_run_at=now()+interval '2 days' where status='active' and id<>mt.id(p_name) and next_run_at is not null;
  update studio.studio_trends_monitors set next_run_at=now()-interval '1 minute', backoff_until=null, budget_hold_until=null where id=mt.id(p_name);
end $$;
-- Claim, lease and (optionally) begin a run of one monitor.
create function mt.arm(p_name text, p_caps jsonb default null, p_begin boolean default true) returns uuid language plpgsql as $$
declare v_run uuid; c jsonb;
begin
  perform mt.due(p_name);
  c := mt.claim(now(),50,p_caps);
  if mt.claimed(c,p_name) is null then raise exception 'monitor % was not claimed: %', p_name, c; end if;
  v_run := (mt.claimed(c,p_name)->>'run_id')::uuid;
  if p_begin then perform mt.lease(v_run); perform mt.begin_run(v_run); end if;
  return v_run;
end $$;
create function mt.disarm(p_name text) returns void language plpgsql as $$
begin perform studio.studio_trends_cancel_runs(mt.loc(p_name),mt.id(p_name),'test',true); end $$;
create function mt.reset(p_name text) returns void language sql as $$
  delete from studio.studio_trends_budget_usage where budget_key='monitor:'||mt.id(p_name) $$;
create function mt.mk(p_name text, n int, p_user text default 'mn_admin_a', p_cad int default 60, p_budget int default 100) returns void language plpgsql as $$
begin
  perform mt.save_yt(p_name,n,p_user,'rival_public',null,array['title','views'],p_cad,p_budget);
  perform mt.start(p_name,p_user);
end $$;
create function mt.save_tk(p_name text, n int, p_user text, p_owner text default 'mn_admin_a') returns void language plpgsql as $$
declare r jsonb;
begin
  r := studio.studio_trends_monitor_save('mon-est-a','estio',p_user,null,null,mt.ch(n),'tiktok','tiktok_user','own_account',mt.uc(n),'tiktok:estio:'||p_owner,array['title','views'],null,null,null,60,100);
  insert into mt.mon values (p_name,'mon-est-a',(r->>'monitorId')::uuid);
end $$;
create function mt.fail(p_run uuid, p_code text, p_retryable boolean, p_after int default null, p_calls int default 0, p_pause text default null) returns jsonb language plpgsql as $$
declare l mt.leases:=mt.lease(p_run); loc text;
begin
  select location_id into loc from studio.studio_trends_monitor_runs where id=p_run;
  return studio.studio_trends_fail_run(loc,p_run,l.job_id,l.worker,l.token,p_code,p_retryable,p_after,p_calls,p_pause);
end $$;
create function mt.settings_version(p_loc text) returns bigint language sql as $$
  select coalesce((select version from studio.studio_trends_settings where location_id=p_loc),0) $$;
create table mt.role_backup as select * from public."UserLocationRole" where false;
create function mt.drop_role(p_user text, p_loc text, p_realm text default 'estio') returns void language sql as $$
  with b as (insert into mt.role_backup select * from public."UserLocationRole" where "userId"=p_realm||':'||p_user and "locationId"=p_loc returning 1)
  delete from public."UserLocationRole" where "userId"=p_realm||':'||p_user and "locationId"=p_loc $$;
create function mt.restore_roles() returns void language sql as $$
  with ins as (insert into public."UserLocationRole" select * from mt.role_backup returning 1) delete from mt.role_backup $$;
create function mt.used(p_key text) returns int language sql as $$
  select coalesce((select sum(units)::int from studio.studio_trends_budget_usage where day=(now() at time zone 'UTC')::date and budget_key=p_key),0) $$;
create function mt.raw_commit(p_run uuid, p_worker text default null, p_token uuid default null, p_calls int default 1) returns jsonb language plpgsql as $$
declare l mt.leases:=mt.lease(p_run); r studio.studio_trends_monitor_runs; v bigint; evidence jsonb;
begin
  select * into r from studio.studio_trends_monitor_runs where id=p_run;
  select version into v from studio.studio_trends_monitor_cursors where location_id=r.location_id and monitor_id=r.monitor_id;
  select jsonb_build_object('evidenceId',c.evidence_ids[1]) into evidence from studio.studio_trends_monitor_consents c
    where c.location_id=r.location_id and c.monitor_id=r.monitor_id and c.version=r.consent_version;
  return studio.studio_trends_commit_page(r.location_id,p_run,l.job_id,coalesce(p_worker,l.worker),coalesce(p_token,l.token),v,null,
    jsonb_build_array(mt.post('VIDFENCE001',now()-interval '2 hours') || evidence),jsonb_build_array(mt.ob('VIDFENCE001','views',1) || evidence),p_calls,null);
end $$;

-- ---- 6. Claim: indexed due work, one run per monitor, a Trends job with ids only -------------------------------------------------------------------
do $$
declare c jsonb; r jsonb; m studio.studio_trends_monitors:=mt.m('yt1'); v_run uuid; j studio.studio_jobs; run studio.studio_trends_monitor_runs; b jsonb; l mt.leases;
begin
  perform mt.eq('yt1 is due', (m.next_run_at <= now())::text, 'true');
  c := mt.act('claim', 'mt.claim()');
  perform mt.eq('one monitor claimed', jsonb_array_length(c->'claimed')::text, '1');
  r := mt.claimed(c,'yt1');
  perform mt.eq('claim result', (r->>'location_id')||'|'||(r->>'started_by')||'|'||(r->>'mode')||'|'||(r->>'platform')||'|'||coalesce(r->>'connection_id','none'), 'mon-est-a|mn_admin_a2|discover|youtube|none');
  v_run := (r->>'run_id')::uuid;
  select * into j from studio.studio_jobs where id=(r->>'job_id')::uuid;
  perform mt.eq('job kind and state', j.kind||'|'||j.status||'|'||j.execution_target||'|'||j.max_attempts||'|'||j.created_by_clerk_user_id, 'studio.trends_monitor|queued|hosted|3|mn_admin_a2');
  perform mt.eq('job payload holds ids only', (select string_agg(k,',' order by k) from jsonb_object_keys(j.payload) k), 'monitorId,runId');
  perform mt.eq('job is not AI-routed', coalesce(j.route::text,'none'), 'none');
  perform mt.eq('job idempotency key', j.idempotency_key, 'trends-monitor:'||v_run);
  select * into run from studio.studio_trends_monitor_runs where id=v_run;
  perform mt.eq('run state', run.status||'|'||run.mode||'|'||run.consent_version||'|'||run.reserved_units, 'queued|discover|2|2');
  perform mt.eq('run keys', (select string_agg(x->>'key'||'='||(x->>'cap'),',') from jsonb_array_elements(run.budget_keys) x), 'global:youtube_project=100000,global:estio:google=100000,location:google=1000,monitor:'||m.id||'=200');
  perform mt.eq('reserved on the monitor', mt.used('monitor:'||m.id)::text, '2');
  perform mt.eq('reserved on the Location', mt.used('location:google')::text, '2');
  perform mt.eq('next run is cadence away (idle 0)', ((select next_run_at from studio.studio_trends_monitors where id=m.id) = now()+interval '120 minutes')::text, 'true');
  -- One run per monitor: nothing more is claimed while it is queued.
  perform mt.eq('no second claim', jsonb_array_length(mt.claim()->'claimed')::text, '0');
  perform mt.err('a second active run is refused by the index',format($q$insert into studio.studio_trends_monitor_runs(location_id,monitor_id,mode,consent_version,budget_day,budget_keys,reserved_units) values ('mon-est-a',%L,'discover',2,current_date,'[]',0)$q$,m.id),'23505');
  -- The worker leases the job through the real queue function; the fence checks the lease.
  l := mt.lease(v_run);
  perform mt.eq('job is leased by the queue', (select status||'|'||lease_owner||'|'||attempts from studio.studio_jobs where id=l.job_id), 'running|mt-worker|1');
  perform mt.err('begin: another worker',format($q$select studio.studio_trends_begin_run('mon-est-a',%L,%L,'other-worker',%L)$q$,v_run,l.job_id,l.token),'40001','lease_lost');
  perform mt.err('begin: another lease token',format($q$select studio.studio_trends_begin_run('mon-est-a',%L,%L,%L,gen_random_uuid())$q$,v_run,l.job_id,l.worker),'40001','lease_lost');
  perform mt.err('begin: a job that is not this run''s',format($q$select studio.studio_trends_begin_run('mon-est-a',%L,gen_random_uuid(),%L,%L)$q$,v_run,l.worker,l.token),'P0002','run_missing');
  perform mt.err('begin: another Location',format($q$select studio.studio_trends_begin_run('mon-est-b',%L,%L,%L,%L)$q$,v_run,l.job_id,l.worker,l.token),'P0002','run_missing');
  perform mt.err('begin: malformed worker',format($q$select studio.studio_trends_begin_run('mon-est-a',%L,%L,'bad worker!',%L)$q$,v_run,l.job_id,l.token),'22023');
  b := mt.act('begin', format('mt.begin_run(%L)',v_run));
  perform mt.eq('begin outcome', b->>'outcome', 'ready');
  perform mt.eq('begin input', (b->>'mode')||'|'||(b->>'platform')||'|'||(b->>'externalAccountId')||'|'||(b->>'consentVersion')||'|'||(b->>'startedBy')||'|'||(b->>'cursorVersion')||'|'||coalesce(b->>'cursor','none'),
    'discover|youtube|'||mt.uc(1)||'|2|mn_admin_a2|1|none');
  perform mt.eq('begin lists the fields and the evidence', (b->'fields')::text||(b->'evidenceIds')::text, '["title", "views"]["t.evidence.youtube"]');
  perform mt.eq('no due checks yet', jsonb_array_length(b->'dueChecks')::text, '0');
  perform mt.eq('run is running', (select status from studio.studio_trends_monitor_runs where id=v_run), 'running');
end $$;

-- ---- 7. Commit: contenders, observations, plan, cursor, in one transaction ----------------------------------------------------------------------
do $$
declare v_run uuid:=mt.run_of('yt1'); r jsonb; l mt.leases:=mt.lease(mt.run_of('yt1')); posts jsonb; obs jsonb; c0 jsonb; n_obs int; n_cont int; m studio.studio_trends_monitors:=mt.m('yt1');
begin
  posts := jsonb_build_array(
    mt.post('VIDAAAAAAA1', now()-interval '6 hours', 'visible', '{"displayFields":{"title":"First post"}}'),
    mt.post('VIDBBBBBBB2', now()-interval '30 minutes'),
    mt.post('VIDCCCCCCC3', null) - 'publishedAt',
    mt.post('VIDDDDDDDD4', now()-interval '2 hours', 'removed'));
  obs := jsonb_build_array(
    mt.ob('VIDAAAAAAA1','views',6000), mt.ob('VIDAAAAAAA1','likes',120), mt.ob('VIDBBBBBBB2','views',10),
    mt.ob('VIDCCCCCCC3','likes',null,'hidden'), mt.ob('VIDDDDDDDD4','views',null,'unavailable'), mt.ob('VIDZZZZZZZZ','views',5));
  c0 := mt.counts();
  r := mt.commit(v_run, posts, obs, 'page2', 2, '{"hiddenCount":1}');
  perform mt.eq('other jobs, records and notices untouched by the commit', mt.counts()::text, c0::text);
  perform mt.eq('commit outcome', r->>'outcome', 'committed');
  perform mt.eq('counts', (r->>'postsNew')||'|'||(r->>'observationsWritten')||'|'||(r->>'observationsSkipped')||'|'||(r->>'checksPlanned')||'|'||(r->>'checksDone'), '4|5|1|14|1');
  -- Contenders: monitor provenance, review state new, origin monitor, alias.
  perform mt.eq('four contenders', (select count(*) from studio.studio_trends_contenders where provenance='scheduled_monitor')::text, '4');
  perform mt.eq('review rows are new at version 1', (select string_agg(distinct rv.state||rv.version,',') from studio.studio_trends_reviews rv join studio.studio_trends_contenders c on c.location_id=rv.location_id and c.id=rv.contender_id where c.provenance='scheduled_monitor'), 'new1');
  perform mt.eq('monitor origins', (select count(*) from studio.studio_trends_origins where monitor_id=m.id and origin='monitor' and request_key is null)::text, '4');
  perform mt.eq('aliases', (select count(*) from studio.studio_trends_contender_aliases a join studio.studio_trends_contenders c on c.location_id=a.location_id and c.id=a.contender_id where c.provenance='scheduled_monitor')::text, '4');
  perform mt.eq('user-entered fields stay empty', (select count(*) from studio.studio_trends_contenders where provenance='scheduled_monitor' and (topic is not null or language is not null or market is not null))::text, '0');
  perform mt.eq('removed post is recorded', (select visibility||'|'||(deleted_at_provider is not null) from studio.studio_trends_contenders where external_id='VIDDDDDDDD4'), 'removed|true');
  perform mt.eq('display fields have a delete-by date', (select (display_fields->>'title')||'|'||(display_delete_by is not null) from studio.studio_trends_contenders where external_id='VIDAAAAAAA1'), 'First post|true');
  perform mt.eq('a post without a publication time', (select (published_at is null)||'|'||visibility from studio.studio_trends_contenders where external_id='VIDCCCCCCC3'), 'true|visible');
  perform mt.eq('retention deadline is set', (select count(*) from studio.studio_trends_contenders where provenance='scheduled_monitor' and monitor_delete_by is null)::text, '0');
  -- Observations: actual ages, checkpoints, backfill, hidden is never zero.
  perform mt.eq('first post at 6 h', (select o.age_seconds||'|'||o.checkpoint_hours||'|'||o.is_backfill||'|'||o.value||'|'||o.provenance||'|'||o.precision||'|'||(o.connection_version is null)||'|'||o.consent_version
    from studio.studio_trends_observations o join studio.studio_trends_contenders c on c.location_id=o.location_id and c.id=o.contender_id where c.external_id='VIDAAAAAAA1' and o.metric='views'),
    '21600|6|true|6000|scheduled_monitor|exact|true|2');
  perform mt.eq('30 minute old post is no checkpoint and not a backfill', (select o.age_seconds||'|'||coalesce(o.checkpoint_hours::text,'null')||'|'||o.is_backfill
    from studio.studio_trends_observations o join studio.studio_trends_contenders c on c.location_id=o.location_id and c.id=o.contender_id where c.external_id='VIDBBBBBBB2'), '1800|null|false');
  perform mt.eq('hidden count is NULL with state hidden', (select o.state||'|'||coalesce(o.value::text,'NULL')||'|'||coalesce(o.age_seconds::text,'NULL')
    from studio.studio_trends_observations o join studio.studio_trends_contenders c on c.location_id=o.location_id and c.id=o.contender_id where c.external_id='VIDCCCCCCC3'), 'hidden|NULL|NULL');
  perform mt.eq('removed post: unavailable, never zero', (select o.state||'|'||coalesce(o.value::text,'NULL')
    from studio.studio_trends_observations o join studio.studio_trends_contenders c on c.location_id=o.location_id and c.id=o.contender_id where c.external_id='VIDDDDDDDD4'), 'unavailable|NULL');
  perform mt.eq('no non-observed row holds a value', (select count(*) from studio.studio_trends_observations where state<>'observed' and value is not null)::text, '0');
  perform mt.eq('every observation has a delete-by date', (select count(*) from studio.studio_trends_observations where delete_by is null)::text, '0');
  -- The plan: only checkpoints still reachable at first sight.
  perform mt.eq('plan for the 6 h old post', (select string_agg(checkpoint_hours||':'||status,',' order by checkpoint_hours) from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id='VIDAAAAAAA1'),
    '6:done,12:planned,24:planned,48:planned,72:planned,168:planned');
  perform mt.eq('plan for the 30 minute old post', (select string_agg(checkpoint_hours::text,',' order by checkpoint_hours) from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id='VIDBBBBBBB2'),
    '1,3,6,12,24,48,72,168');
  perform mt.eq('no plan without a publication time, none for a removed post', (select count(*) from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id in ('VIDCCCCCCC3','VIDDDDDDDD4'))::text, '0');
  -- Cursor, run, monitor.
  perform mt.eq('cursor advanced with the page', (select cursor||version from studio.studio_trends_monitor_cursors where monitor_id=m.id), 'page22');
  perform mt.eq('run committed', (select status||'|'||calls_used||'|'||posts_seen||'|'||observations_written||'|'||cursor_out from studio.studio_trends_monitor_runs where id=v_run), 'committed|2|4|5|page2');
  perform mt.eq('monitor success state', (select (last_success_at is not null)||'|'||idle_streak||'|'||(next_run_at<=now())||'|'||(backoff_until is null) from studio.studio_trends_monitors where id=m.id), 'true|0|true|true');
  perform mt.eq('budget settled to the calls used', mt.used('monitor:'||m.id)::text, '2');
  -- A retry of the same page is a no-op: nothing is written twice.
  select count(*) into n_obs from studio.studio_trends_observations; select count(*) into n_cont from studio.studio_trends_contenders;
  r := mt.commit(v_run, posts, obs, 'page2', 2, null, 1);
  perform mt.eq('retry returns already_committed', r->>'outcome', 'already_committed');
  perform mt.eq('retry writes nothing', (select count(*) from studio.studio_trends_observations)||'|'||(select count(*) from studio.studio_trends_contenders)||'|'||(select cursor||version from studio.studio_trends_monitor_cursors where monitor_id=m.id), n_obs||'|'||n_cont||'|page22');
  perform mt.eq('the job completes', mt.complete(v_run)::text, 'true');
end $$;

-- Second page: stale cursor, counter correction, no new posts, idle backoff.
do $$
declare v_run uuid; c jsonb; b jsonb; r jsonb; n_obs int; m studio.studio_trends_monitors:=mt.m('yt1');
begin
  c := mt.claim();
  perform mt.eq('claimed again for the next page', (mt.claimed(c,'yt1')->>'mode'), 'discover');
  v_run := (mt.claimed(c,'yt1')->>'run_id')::uuid;
  b := mt.begin_run(v_run);
  perform mt.eq('saved cursor', (b->>'cursor')||'|'||(b->>'cursorVersion'), 'page2|2');
  select count(*) into n_obs from studio.studio_trends_observations;
  -- A stale expected cursor version: no writes, the run stays open.
  r := mt.commit(v_run, jsonb_build_array(mt.post('VIDNEWSTALE',now()-interval '1 hour')), jsonb_build_array(mt.ob('VIDNEWSTALE','views',1)), null, 1, null, 1);
  perform mt.eq('stale cursor answer', (r->>'outcome')||'|'||(r->>'reason'), 'already_committed|stale_cursor');
  perform mt.eq('stale cursor writes nothing', (select count(*) from studio.studio_trends_observations)||'|'||(select count(*) from studio.studio_trends_contenders where external_id='VIDNEWSTALE')||'|'||(select status from studio.studio_trends_monitor_runs where id=v_run), n_obs||'|0|running');
  -- The real page: a counter correction, a hidden count again, one display change, and a post that is new to this monitor.
  r := mt.commit(v_run, jsonb_build_array(mt.post('VIDAAAAAAA1', now()-interval '6 hours', 'visible', '{"displayFields":{"title":"Renamed"}}'), mt.post('VIDFFFFFFF6', now()-interval '40 minutes')),
    jsonb_build_array(mt.ob('VIDAAAAAAA1','views',6100), mt.ob('VIDCCCCCCC3','likes',null,'hidden'), mt.ob('VIDFFFFFFF6','views',3)), null, 1);
  perform mt.eq('second page counts', (r->>'postsNew')||'|'||(r->>'postsUpdated')||'|'||(r->>'observationsWritten')||'|'||(r->>'checksPlanned'), '1|1|3|8');
  perform mt.eq('a correction is a new observation, not an overwrite', (select string_agg(o.value::text||':'||o.is_backfill, ',' order by o.id) from studio.studio_trends_observations o join studio.studio_trends_contenders c on c.location_id=o.location_id and c.id=o.contender_id where c.external_id='VIDAAAAAAA1' and o.metric='views'), '6000:true,6100:false');
  perform mt.eq('hidden twice, still NULL', (select count(*)||'|'||count(value) from studio.studio_trends_observations o join studio.studio_trends_contenders c on c.location_id=o.location_id and c.id=o.contender_id where c.external_id='VIDCCCCCCC3'), '2|0');
  perform mt.eq('display fields follow the latest page', (select display_fields->>'title' from studio.studio_trends_contenders where external_id='VIDAAAAAAA1'), 'Renamed');
  perform mt.eq('cursor cleared at the end of the cycle', (select coalesce(cursor,'none')||version from studio.studio_trends_monitor_cursors where monitor_id=m.id), 'none3');
  perform mt.eq('the review state is untouched', (select count(*) from studio.studio_trends_reviews where state<>'new' or version<>1)::text, '0');
  perform mt.complete(v_run);
end $$;
-- A third cycle without new posts: idle streak 1, next run at cadence x 2.
do $$
declare r jsonb;
begin
  update studio.studio_trends_monitors set next_run_at=now()-interval '1 minute' where id=mt.id('yt1');
  r := mt.cycle('yt1', jsonb_build_array(mt.post('VIDAAAAAAA1', now()-interval '6 hours')), jsonb_build_array(mt.ob('VIDAAAAAAA1','views',6150)), null, now());
  perform mt.eq('no new posts', r->>'postsNew', '0');
  perform mt.eq('idle streak grows', (select idle_streak::text from studio.studio_trends_monitors where id=mt.id('yt1')), '1');
  perform mt.eq('next run is cadence x 2', ((select next_run_at from studio.studio_trends_monitors where id=mt.id('yt1')) = now()+interval '240 minutes')::text, 'true');
end $$;

-- Idle backoff: cadence x 2^min(idle_streak, 4), capped at 24 h.
do $$
declare k int; c jsonb; v_exp interval; v_got timestamptz; m studio.studio_trends_monitors:=mt.m('yt1');
begin
  for k in 0..6 loop
    update studio.studio_trends_monitors set idle_streak=k, next_run_at=now()-interval '1 minute' where id=m.id;
    c := mt.claim();
    perform mt.eq('claimed at idle '||k, (mt.claimed(c,'yt1') is not null)::text, 'true');
    v_exp := least(interval '24 hours', interval '120 minutes' * (2 ^ least(k,4)));
    perform mt.eq('idle '||k||' backoff', ((select next_run_at from studio.studio_trends_monitors where id=m.id) = now()+v_exp)::text, 'true');
    perform mt.disarm('yt1');
  end loop;
  perform mt.eq('24 h cap reached at idle 4', (interval '120 minutes' * 16 > interval '24 hours')::text, 'true');
  update studio.studio_trends_monitors set idle_streak=1, next_run_at=now()+interval '240 minutes' where id=m.id;
  perform mt.eq('the cancelled runs gave their budget back', mt.used('monitor:'||m.id)::text, '4');
end $$;

select 'part 2a ok' as result;

-- ---- 8. Budgets: per monitor, per Location, per connection; a missing cap is a zero cap; reservations are refunded ------------------------------------
do $$
declare c jsonb; m studio.studio_trends_monitors; run uuid; v_midnight timestamptz:=((now() at time zone 'UTC')::date+1)::timestamp at time zone 'UTC';
begin
  perform mt.mk('yt2',2,'mn_admin_a',60,4);
  m := mt.m('yt2');
  perform mt.due('yt2');
  c := mt.claim(now(),50,'{"callsPerRun":1,"connectionDaily":100,"appDaily":{"google":100000},"youtubeProjectDaily":100000}');
  perform mt.eq('no Location cap: nothing claimed', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|1');
  m := mt.m('yt2');
  perform mt.eq('held until the next UTC day', (m.budget_hold_until=v_midnight)||'|'||(m.next_run_at>=v_midnight), 'true|true');
  perform mt.eq('no run, no usage', (select count(*) from studio.studio_trends_monitor_runs where monitor_id=m.id)||'|'||mt.used('monitor:'||m.id), '0|0');
  c := mt.claim();
  perform mt.eq('a held monitor is not claimed or counted again', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|0');
  perform mt.due('yt2');
  c := mt.claim(now(),50,mt.caps(1000,1,2));
  perform mt.eq('Location cap below the call reservation', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|1');
  perform mt.due('yt2');
  c := mt.claim(now(),50,mt.caps(1000,1000,1));
  perform mt.eq('monitor with room is claimed', jsonb_array_length(c->'claimed')::text, '1');
  perform mt.eq('reserved on both keys', mt.used('monitor:'||m.id)||'|'||mt.used('location:google'), '1|'||mt.used('location:google'));
  perform mt.disarm('yt2');
  perform mt.eq('a cancelled queued run is refunded', mt.used('monitor:'||m.id)::text, '0');
  -- Two runs of two calls use the daily budget of four; the third is skipped.
  run := mt.arm('yt2'); perform mt.commit(run,'[]','[]',null,2); perform mt.complete(run);
  perform mt.eq('first run used 2', mt.used('monitor:'||m.id)::text, '2');
  perform mt.eq('refresh reports too few units for discovery', studio.studio_trends_monitor_refresh('mon-est-a','estio','mn_admin_a',m.id)->>'outcome', 'budget');
  run := mt.arm('yt2'); perform mt.commit(run,'[]','[]',null,2); perform mt.complete(run);
  perform mt.eq('second run used 4', mt.used('monitor:'||m.id)::text, '4');
  perform mt.due('yt2');
  c := mt.claim();
  perform mt.eq('budget spent: skipped', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|1');
  perform mt.eq('refresh reports the budget', studio.studio_trends_monitor_refresh('mon-est-a','estio','mn_admin_a',m.id)->>'outcome', 'budget');
  perform mt.eq('monitor list shows calls today', (studio.studio_trends_monitor_list('mon-est-a','estio','mn_admin_a',m.id)->0->>'callsToday'), '4');
end $$;
-- A commit above the cap is refused as a whole; a failure settles without enforcing.
do $$
declare run uuid; m studio.studio_trends_monitors; n int;
begin
  perform mt.mk('yt3',3,'mn_admin_a',60,4);
  m := mt.m('yt3');
  run := mt.arm('yt3', mt.caps(1000,1000,1));
  perform mt.eq('one call reserved', mt.used('monitor:'||m.id)::text, '1');
  select count(*) into n from studio.studio_trends_contenders where external_id='VIDFENCE001';
  perform mt.err('commit above the monitor cap', format($q$select mt.raw_commit(%L,null,null,5)$q$,run), 'TR002', 'budget_exhausted');
  perform mt.eq('nothing was written', (select status from studio.studio_trends_monitor_runs where id=run)||'|'||(select count(*) from studio.studio_trends_contenders where external_id='VIDFENCE001')||'|'||mt.used('monitor:'||m.id)||'|'||(select version from studio.studio_trends_monitor_cursors where monitor_id=m.id),
    'running|'||n||'|1|1');
  perform mt.raw_commit(run,null,null,2);
  perform mt.eq('commit within the cap', mt.used('monitor:'||m.id)::text, '2');
  perform mt.complete(run);
  perform mt.eq('the post of the commit exists', (select count(*) from studio.studio_trends_contenders where external_id='VIDFENCE001')::text, '1');
end $$;

-- ---- 9. fail_run: backoff, pause, idempotence --------------------------------------------------------------------------------------------------
do $$
declare run uuid; m studio.studio_trends_monitors; r jsonb; c jsonb; l mt.leases; v_loc text:='mon-est-a';
begin
  perform mt.mk('yt4',4,'mn_admin_a',60,4);
  m := mt.m('yt4');
  run := mt.arm('yt4'); l := mt.lease(run);
  perform mt.err('fail: another worker', format($q$select studio.studio_trends_fail_run(%L,%L,%L,'other',%L,'upstream',true,null,0,null)$q$,v_loc,run,l.job_id,l.token),'40001','lease_lost');
  perform mt.err('fail: malformed code', format($q$select studio.studio_trends_fail_run(%L,%L,%L,%L,%L,'Bad Code',true,null,0,null)$q$,v_loc,run,l.job_id,l.worker,l.token),'22023');
  perform mt.err('fail: negative retry', format($q$select studio.studio_trends_fail_run(%L,%L,%L,%L,%L,'upstream',true,-1,0,null)$q$,v_loc,run,l.job_id,l.worker,l.token),'22023');
  perform mt.err('fail: calls out of range', format($q$select studio.studio_trends_fail_run(%L,%L,%L,%L,%L,'upstream',true,null,1001,null)$q$,v_loc,run,l.job_id,l.worker,l.token),'22023');
  r := mt.fail(run,'rate_limited',true,120,5);
  m := mt.m('yt4');
  perform mt.eq('rate limited result', (r->>'outcome')||'|'||(r->>'paused'), 'failed|false');
  perform mt.eq('rate limited: backoff from retry-after', (m.backoff_until = now()+interval '120 seconds')||'|'||(m.next_run_at >= m.backoff_until)||'|'||m.failure_streak||'|'||m.last_error_code||'|'||m.status, 'true|true|1|rate_limited|active');
  perform mt.eq('the run is failed with its calls', (select status||'|'||error_code||'|'||calls_used from studio.studio_trends_monitor_runs where id=run), 'failed|rate_limited|5');
  perform mt.eq('a failure settles without enforcing the cap', mt.used('monitor:'||m.id)::text, '5');
  perform mt.eq('a second failure on the closed run', mt.fail(run,'upstream',true)->>'outcome', 'already_closed');
  perform mt.complete(run);
  -- In backoff the monitor is not claimed even when due.
  update studio.studio_trends_monitors set next_run_at=now()-interval '1 minute' where id=m.id;
  c := mt.claim();
  perform mt.eq('no claim during backoff', jsonb_array_length(c->'claimed')::text, '0');
  perform mt.eq('refresh reports the backoff', studio.studio_trends_monitor_refresh('mon-est-a','estio','mn_admin_a',m.id)->>'outcome', 'backoff');
  -- Retry-after bounds: default 15 min, at most 24 h, at least 60 s.
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.fail(run,'rate_limited',true,null,0); perform mt.complete(run);
  perform mt.eq('default 15 minutes', ((select backoff_until from studio.studio_trends_monitors where id=m.id) = now()+interval '900 seconds')::text, 'true');
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.fail(run,'rate_limited',true,999999,0); perform mt.complete(run);
  perform mt.eq('capped at 24 hours', ((select backoff_until from studio.studio_trends_monitors where id=m.id) = now()+interval '86400 seconds')::text, 'true');
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.fail(run,'rate_limited',true,10,0); perform mt.complete(run);
  perform mt.eq('at least one minute', ((select backoff_until from studio.studio_trends_monitors where id=m.id) = now()+interval '60 seconds')::text, 'true');
  -- Other retryable failures back off 5 min x 2^failures.
  update studio.studio_trends_monitors set failure_streak=0 where id=m.id;
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.fail(run,'upstream',true); perform mt.complete(run);
  perform mt.eq('first retryable failure: 5 minutes', ((select backoff_until from studio.studio_trends_monitors where id=m.id) = now()+interval '5 minutes')||'|'||(select failure_streak from studio.studio_trends_monitors where id=m.id), 'true|1');
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.fail(run,'upstream',true); perform mt.complete(run);
  perform mt.eq('second: 10 minutes', ((select backoff_until from studio.studio_trends_monitors where id=m.id) = now()+interval '10 minutes')||'|'||(select failure_streak from studio.studio_trends_monitors where id=m.id), 'true|2');
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.fail(run,'upstream',true,30); perform mt.complete(run);
  perform mt.eq('explicit retry-after wins', ((select backoff_until from studio.studio_trends_monitors where id=m.id) = now()+interval '30 seconds')::text, 'true');
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.fail(run,'bad_request',false); perform mt.complete(run);
  perform mt.eq('a non-retryable failure sets no backoff', ((select backoff_until from studio.studio_trends_monitors where id=m.id) is null)||'|'||(select status||'|'||last_error_code from studio.studio_trends_monitors where id=m.id), 'true|active|bad_request');
  -- Auth and permission failures pause the monitor.
  perform mt.reset('yt4'); run := mt.arm('yt4'); r := mt.fail(run,'auth',false); perform mt.complete(run);
  m := mt.m('yt4');
  perform mt.eq('auth pauses', (r->>'paused')||'|'||(r->>'pauseReason')||'|'||m.status||'|'||m.status_reason, 'true|connection_needs_reconnect|paused|connection_needs_reconnect');
  perform mt.start('yt4');
  perform mt.reset('yt4'); run := mt.arm('yt4'); r := mt.fail(run,'permission',false,null,0,'scope_missing'); perform mt.complete(run);
  perform mt.eq('permission pauses with the given reason', (r->>'pauseReason')||'|'||mt.reason('yt4'), 'scope_missing|scope_missing');
  perform mt.start('yt4');
  -- A committed run cannot be failed afterwards.
  perform mt.reset('yt4'); run := mt.arm('yt4'); perform mt.commit(run); 
  perform mt.eq('fail after commit', mt.fail(run,'upstream',true)->>'outcome', 'already_committed');
  perform mt.complete(run);
end $$;

-- ---- 10. Worker fences: each stops a write with its own SQLSTATE -------------------------------------------------------------------------------
do $$
declare run uuid; l mt.leases; r jsonb; v_ver bigint; v_loc text:='mon-est-a'; m studio.studio_trends_monitors;
begin
  perform mt.mk('yt5',5);
  m := mt.m('yt5');
  run := mt.arm('yt5'); l := mt.lease(run);
  perform mt.err('commit: another worker', format($q$select mt.raw_commit(%L,'someone-else')$q$,run),'40001','lease_lost');
  perform mt.err('commit: another lease token', format($q$select mt.raw_commit(%L,null,gen_random_uuid())$q$,run),'40001','lease_lost');
  update studio.studio_jobs set lease_expires_at=now()-interval '1 second' where id=l.job_id;
  perform mt.err('commit: expired lease', format($q$select mt.raw_commit(%L)$q$,run),'40001','lease_lost');
  update studio.studio_jobs set lease_expires_at=now()+interval '10 minutes' where id=l.job_id;
  -- The starter is no longer a member.
  perform mt.drop_role('mn_admin_a',v_loc);
  perform mt.err('commit: membership removed', format($q$select mt.raw_commit(%L)$q$,run),'42501','authority_lost');
  perform mt.err('begin: membership removed', format($q$select mt.begin_run(%L)$q$,run),'42501','authority_lost');
  perform mt.restore_roles();
  -- Only a member: not enough.
  update public."UserLocationRole" set role='MEMBER' where "userId"='estio:mn_admin_a' and "locationId"=v_loc;
  perform mt.err('commit: the starter is only a member now', format($q$select mt.raw_commit(%L)$q$,run),'42501','authority_lost');
  update public."UserLocationRole" set role='ADMIN' where "userId"='estio:mn_admin_a' and "locationId"=v_loc;
  -- Trends switched off.
  perform studio.studio_trends_set_enabled(v_loc,'estio','mn_admin_a',false,mt.settings_version(v_loc));
  perform mt.err('commit: Trends disabled', format($q$select mt.raw_commit(%L)$q$,run),'55000','trends_disabled');
  perform mt.eq('a disabled Location gets no claims', jsonb_array_length((select mt.claim(now()+interval '3 days'))->'claimed')::text, '0');
  perform studio.studio_trends_set_enabled(v_loc,'estio','mn_admin_a',true,mt.settings_version(v_loc));
  -- Monitor paused underneath the run.
  update studio.studio_trends_monitors set status='paused' where id=m.id;
  perform mt.err('commit: monitor not active', format($q$select mt.raw_commit(%L)$q$,run),'42501','monitor_not_active');
  update studio.studio_trends_monitors set status='active' where id=m.id;
  perform mt.eq('after every fence the run is untouched', (select status from studio.studio_trends_monitor_runs where id=run)||'|'||(select count(*) from studio.studio_trends_contenders where external_id='VIDFENCE001'), 'running|1');
  -- fail_run needs the lease only: the worker can always report a failure, whoever lost authority.
  perform mt.drop_role('mn_admin_a',v_loc);
  r := mt.fail(run,'authority_lost',false);
  perform mt.restore_roles();
  perform mt.eq('a failure is recorded without authority', r->>'outcome', 'failed');
  perform mt.complete(run);
end $$;
-- Pause, then start again while a run is in flight: the old consent no longer authorizes the write.
do $$
declare run uuid; m studio.studio_trends_monitors;
begin
  perform mt.mk('yt6',6);
  m := mt.m('yt6');
  run := mt.arm('yt6');
  perform studio.studio_trends_monitor_pause('mon-est-a','estio','mn_admin_a',m.id,null);
  perform mt.err('commit: paused', format($q$select mt.raw_commit(%L)$q$,run),'42501','monitor_not_active');
  perform mt.start('yt6');
  perform mt.eq('a new consent version', (select consent_version from studio.studio_trends_monitors where id=m.id)::text, '2');
  perform mt.err('commit: consent changed', format($q$select mt.raw_commit(%L)$q$,run),'TR001','consent_changed');
  perform mt.err('begin: consent changed', format($q$select mt.begin_run(%L)$q$,run),'TR001','consent_changed');
  perform mt.fail(run,'consent_changed',false); perform mt.complete(run);
  -- The new run carries the new consent version.
  run := mt.arm('yt6');
  perform mt.eq('the next run is on consent 2', (select consent_version from studio.studio_trends_monitor_runs where id=run)::text, '2');
  perform mt.disarm('yt6');
end $$;
-- Revoke while a run is running, and while one is queued.
do $$
declare run uuid; m studio.studio_trends_monitors; v_job uuid; v_before bigint; r jsonb; v_id uuid;
begin
  perform mt.mk('yt7',7);
  m := mt.m('yt7');
  perform mt.cycle('yt7','[]','[]','pg2');
  perform mt.eq('a cursor is saved', (select cursor from studio.studio_trends_monitor_cursors where monitor_id=m.id), 'pg2');
  run := mt.arm('yt7');
  select version into v_before from studio.studio_trends_monitor_cursors where monitor_id=m.id;
  r := studio.studio_trends_monitor_revoke('mon-est-a','estio','mn_admin_a',m.id,null);
  perform mt.eq('revoked', r->>'status', 'revoked');
  perform mt.eq('the running run is cancelled', (select status||'|'||error_code from studio.studio_trends_monitor_runs where id=run), 'cancelled|revoked');
  perform mt.eq('consent is revoked', (select (revoked_at is not null)||'|'||revoked_by from studio.studio_trends_monitor_consents where monitor_id=m.id and version=1), 'true|mn_admin_a');
  perform mt.eq('the cursor is cleared', (select coalesce(cursor,'none')||'|'||(version=v_before+1) from studio.studio_trends_monitor_cursors where monitor_id=m.id), 'none|true');
  perform mt.eq('no schedule is left', (select (next_run_at is null)||'|'||(backoff_until is null) from studio.studio_trends_monitors where id=m.id), 'true|true');
  perform mt.err('commit: revoked', format($q$select mt.raw_commit(%L)$q$,run),'42501','run_not_active');
  perform mt.err('begin: revoked', format($q$select mt.begin_run(%L)$q$,run),'42501','run_not_active');
  perform mt.eq('a second revoke is a no-op', studio.studio_trends_monitor_revoke('mon-est-a','estio','mn_admin_a',m.id,null)->>'changed', 'false');
  perform mt.err('start after revoke','select studio.studio_trends_monitor_start(''mon-est-a'',''estio'',''mn_admin_a'','||quote_literal(m.id)||',(select version from studio.studio_trends_monitors where id='||quote_literal(m.id)||'),null,array[''e''],array[''o''])','55000','monitor_revoked');
  perform mt.err('resume after revoke','select studio.studio_trends_monitor_resume(''mon-est-a'',''estio'',''mn_admin_a'','||quote_literal(m.id)||',null)','55000','monitor_not_paused');
  perform mt.eq('the account can be monitored again', (mt.save_yt('yt7b',7,'mn_admin_a','rival_public')->>'status'), 'draft');
  -- Queued run: the job is cancelled, with its event, and the reservation is refunded.
  perform mt.mk('yt8',8);
  m := mt.m('yt8');
  run := mt.arm('yt8', null, false);
  select job_id into v_job from studio.studio_trends_monitor_runs where id=run;
  perform mt.eq('queued with a reservation', mt.used('monitor:'||m.id)::text, '2');
  perform studio.studio_trends_monitor_revoke('mon-est-a','estio','mn_admin_a',m.id,null);
  perform mt.eq('queued run cancelled', (select status from studio.studio_trends_monitor_runs where id=run), 'cancelled');
  perform mt.eq('its job is cancelled with an event', (select status||'|'||last_error_code from studio.studio_jobs where id=v_job)||'|'||(select count(*) from studio.studio_job_events where job_id=v_job and event='cancelled'), 'cancelled|trends_run_cancelled|1');
  perform mt.eq('the reservation is refunded', mt.used('monitor:'||m.id)::text, '0');
end $$;
-- ---- 11. Dispatch denial, claim-time pauses, a disabled Location ------------------------------------------------------------------------------------
do $$
declare run uuid; m studio.studio_trends_monitors; r jsonb; c jsonb; v_job uuid;
begin
  perform mt.mk('yt10',10);
  m := mt.m('yt10');
  run := mt.arm('yt10', null, false);
  select job_id into v_job from studio.studio_trends_monitor_runs where id=run;
  perform mt.err('dispatch denied: bad reason', format($q$select studio.studio_trends_dispatch_denied('mon-est-a',%L,'Bad Reason',false)$q$,run),'22023');
  perform mt.err('dispatch denied: unknown run', $q$select studio.studio_trends_dispatch_denied('mon-est-a',gen_random_uuid(),'denied',false)$q$,'P0002');
  perform mt.err('dispatch denied: another Location', format($q$select studio.studio_trends_dispatch_denied('mon-est-b',%L,'denied',false)$q$,run),'P0002');
  r := studio.studio_trends_dispatch_denied('mon-est-a',run,'not_allowed',false);
  perform mt.eq('denied without a pause', (r->>'cancelled')||'|'||mt.status('yt10')||'|'||(select status from studio.studio_jobs where id=v_job)||'|'||mt.used('monitor:'||m.id), 'true|active|cancelled|0');
  run := mt.arm('yt10', null, false);
  r := studio.studio_trends_dispatch_denied('mon-est-a',run,'authority_lost',true);
  perform mt.eq('denied with a pause', mt.status('yt10')||'|'||mt.reason('yt10')||'|'||(select status from studio.studio_trends_monitor_runs where id=run), 'paused|authority_lost|cancelled');
  perform mt.eq('a second denial changes nothing', (studio.studio_trends_dispatch_denied('mon-est-a',run,'authority_lost',true)->>'cancelled'), 'false');
end $$;
-- A starter without membership: the claim pauses the monitor (Substo Location, so other tests keep their principals).
do $$
declare r jsonb; c jsonb; m studio.studio_trends_monitors; run uuid;
begin
  r := studio.studio_trends_monitor_save('mon-sub-a','substo','mn_sub_admin',null,null,'b0000000-0000-4000-8000-000000000201','youtube','youtube_channel','rival_public',mt.uc(21),null,array['title','views'],null,null,null,60,100);
  insert into mt.mon values ('sub1','mon-sub-a',(r->>'monitorId')::uuid);
  perform mt.start('sub1','mn_sub_admin');
  perform mt.due('sub1');
  c := mt.claim();
  perform mt.eq('Substo monitor claimed under its own app', (mt.claimed(c,'sub1')->>'app')||'|'||(mt.claimed(c,'sub1')->>'location_id'), 'substo|mon-sub-a');
  perform mt.disarm('sub1');
  perform mt.drop_role('mn_sub_admin','mon-sub-a','substo');
  perform mt.due('sub1');
  c := mt.claim();
  perform mt.eq('starter without membership: paused, not claimed', jsonb_array_length(c->'claimed')||'|'||(c->>'paused')||'|'||mt.status('sub1')||'|'||mt.reason('sub1'), '0|1|paused|authority_lost');
  perform mt.err('another admin cannot resume: start again', format($q$select studio.studio_trends_monitor_resume('mon-sub-a','substo','mn_dual',%L,null)$q$,mt.id('sub1')),'55000','start_again');
  perform mt.restore_roles();
  perform mt.eq('the starter is back: resume works with the same consent', studio.studio_trends_monitor_resume('mon-sub-a','substo','mn_sub_admin',mt.id('sub1'),null)->>'status', 'active');
  perform mt.eq('pause again for the next step', studio.studio_trends_monitor_pause('mon-sub-a','substo','mn_sub_admin',mt.id('sub1'),null)->>'status', 'paused');
  perform mt.eq('start again by an admin', mt.start('sub1','mn_sub_admin')->>'status', 'active');
  -- A soft-deleted channel record stops the monitor at the next claim.
  perform mt.due('sub1');
  update studio.studio_records set deleted_at=now() where location_id='mon-sub-a' and id='b0000000-0000-4000-8000-000000000201';
  c := mt.claim();
  perform mt.eq('removed channel: paused', (c->>'paused')||'|'||mt.status('sub1')||'|'||mt.reason('sub1'), '1|paused|channel_removed');
  update studio.studio_records set deleted_at=null where location_id='mon-sub-a' and id='b0000000-0000-4000-8000-000000000201';
end $$;

-- ---- 12. Observe mode, checkpoints, a delayed page, missed checks ------------------------------------------------------------------------------------
do $$
declare run uuid; r jsonb; c jsonb; b jsonb; m studio.studio_trends_monitors; v_cont uuid;
begin
  perform mt.mk('yt11',11,'mn_admin_a',60,100);
  m := mt.m('yt11');
  -- First page: a 65 minute old post, no observation yet. Checkpoint 1 h is due now and open for a few more minutes.
  run := mt.arm('yt11');
  r := mt.commit(run, jsonb_build_array(mt.post('VIDOBSERV01', now()-interval '65 minutes'), mt.post('VIDOBSERV02', now()-interval '200 minutes')), '[]', null, 1);
  perform mt.complete(run);
  perform mt.eq('plan: 1 h is due, later ones wait', (select string_agg(p.checkpoint_hours||':'||p.status,',' order by p.checkpoint_hours) from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id='VIDOBSERV01'),
    '1:planned,3:planned,6:planned,12:planned,24:planned,48:planned,72:planned,168:planned');
  perform mt.eq('plan: a 200 minute old post starts at 3 h', (select string_agg(p.checkpoint_hours::text,',' order by p.checkpoint_hours) from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id='VIDOBSERV02'),
    '3,6,12,24,48,72,168');
  -- The monitor is not due for discovery, but a check is: observe mode.
  update studio.studio_trends_monitors set next_run_at=now()+interval '1 hour' where id=m.id;
  update studio.studio_trends_monitors set next_run_at=now()+interval '2 days' where status='active' and id<>m.id and next_run_at is not null;
  c := mt.claim();
  perform mt.eq('observe mode claim', mt.claimed(c,'yt11')->>'mode', 'observe');
  run := (mt.claimed(c,'yt11')->>'run_id')::uuid;
  perform mt.eq('observe claim leaves the schedule alone', ((select next_run_at from studio.studio_trends_monitors where id=m.id) = now()+interval '1 hour')::text, 'true');
  b := mt.begin_run(run);
  perform mt.eq('begin lists both due checks, earliest first', (b->>'mode')||'|'||(b->'dueChecks'->0->>'externalId')||'|'||(b->'dueChecks'->0->>'checkpointHours')||'|'||(b->'dueChecks'->1->>'externalId')||'|'||(b->'dueChecks'->1->>'checkpointHours')||'|'||jsonb_array_length(b->'dueChecks'), 'observe|VIDOBSERV02|3|VIDOBSERV01|1|2');
  r := mt.commit(run,'[]',jsonb_build_array(mt.ob('VIDOBSERV01','views',77)),null,1);
  perform mt.complete(run);
  perform mt.eq('the check is done', (r->>'checksDone')||'|'||(select p.status||'|'||(p.observation_run_id=run) from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id='VIDOBSERV01' and p.checkpoint_hours=1), '1|done|true');
  perform mt.eq('the observation is at the 1 h checkpoint, not a backfill', (select o.checkpoint_hours||'|'||o.is_backfill||'|'||o.age_seconds from studio.studio_trends_observations o join studio.studio_trends_contenders c on c.location_id=o.location_id and c.id=o.contender_id where c.external_id='VIDOBSERV01'), '1|false|3900');
  perform mt.eq('an observe run does not change the idle streak or the schedule', (select idle_streak||'|'||(next_run_at = now()+interval '1 hour') from studio.studio_trends_monitors where id=m.id), '0|true');
  -- Late: an hour later the 3 h check of the second post has passed its window (3 h + 15 %) without an observation: it is missed.
  c := mt.claim(now()+interval '60 minutes');
  perform mt.eq('windows that passed are missed', (select string_agg(p.checkpoint_hours||':'||p.status,',' order by p.checkpoint_hours) from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id='VIDOBSERV02' and p.checkpoint_hours<=6),
    '3:missed,6:planned');
  perform mt.disarm('yt11');
  perform mt.eq('coverage counts', (studio.studio_trends_monitor_list('mon-est-a','estio','mn_admin_a',m.id)->0->'coverage'->>'checksMissed')||'|'||(studio.studio_trends_monitor_list('mon-est-a','estio','mn_admin_a',m.id)->0->'coverage'->>'checksDone'), '1|1');
end $$;

-- ---- 13. Connections: version, share, revoke; the T1 hook pauses monitors -------------------------------------------------------------------------
do $$
declare run uuid; c jsonb; m studio.studio_trends_monitors; v_old uuid; v_conn text:='tiktok:estio:mn_admin_a';
begin
  perform mt.eq('mn_admin_a connects TikTok', mt.connect('mn_admin_a','tiktok',1,array['tiktok_user'])::text, 'true');
  perform mt.save_tk('tk1',1,'mn_admin_a');
  perform mt.err('a monitor with a connection needs its version to start', format($q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_admin_a',%L,%L,null,array['e'],array['o'])$q$,mt.id('tk1'),(mt.m('tk1')).version),'22023','invalid_start');
  perform mt.eq('start binds the connection version', (mt.start('tk1')->>'status'), 'active');
  m := mt.m('tk1');
  perform mt.eq('consent keeps the connection version', (select connection_version::text from studio.studio_trends_monitor_consents where monitor_id=m.id and version=1), mt.cv(v_conn)::text);
  -- Connection budget: a missing cap is zero; a low cap skips; a cap with room claims.
  perform mt.due('tk1');
  c := mt.claim(now(),50,'{"callsPerRun":2,"locationDaily":{"tiktok":1000},"appDaily":{"tiktok":100000}}');
  perform mt.eq('no connection cap: skipped', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|1');
  perform mt.due('tk1');
  c := mt.claim(now(),50,'{"callsPerRun":2,"connectionDaily":0,"locationDaily":{"tiktok":1000},"appDaily":{"tiktok":100000}}');
  perform mt.eq('connection cap below the reservation', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|1');
  perform mt.due('tk1');
  c := mt.claim(now(),50,'{"callsPerRun":2,"connectionDaily":2,"locationDaily":{"tiktok":1000},"appDaily":{"tiktok":100000}}');
  perform mt.eq('connection cap with room', (mt.claimed(c,'tk1')->>'connection_id')||'|'||mt.used('connection:'||v_conn)||'|'||mt.used('location:tiktok'), v_conn||'|1|1');
  perform mt.eq('the claim names the connection version', (mt.claimed(c,'tk1')->>'connection_version'), mt.cv(v_conn)::text);
  perform mt.disarm('tk1');
  perform mt.eq('refunded on every key', mt.used('connection:'||v_conn)||'|'||mt.used('location:tiktok')||'|'||mt.used('monitor:'||m.id), '0|0|0');
  -- Reconnect: a new connection version stops the write; the claim pauses the monitor.
  run := mt.arm('tk1');
  perform mt.eq('mn_admin_a reconnects', mt.connect('mn_admin_a','tiktok',2,array['tiktok_user'])::text, 'true');
  perform mt.err('commit: connection version changed', format($q$select mt.raw_commit(%L)$q$,run),'TR001','connection_version_changed');
  perform mt.fail(run,'connection_changed',false); perform mt.complete(run);
  perform mt.due('tk1');
  c := mt.claim();
  perform mt.eq('claim: the connection changed, the monitor is paused', (c->>'paused')||'|'||mt.status('tk1')||'|'||mt.reason('tk1'), '1|paused|connection_changed');
  perform mt.err('resume with the old consent', format($q$select studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a',%L,null)$q$,mt.id('tk1')),'55000','connection_version_changed');
  perform mt.eq('start again with the new version', (mt.start('tk1')->>'consentVersion'), '2');
end $$;
do $$
declare run uuid; r jsonb; c jsonb; v_conn text:='tiktok:estio:mn_admin_a'; v_share uuid; run2 uuid;
begin
  -- A monitor started by a second admin on the first admin's connection needs a share.
  perform mt.save_tk('tk2',2,'mn_admin_a2');
  perform mt.err('start without a share', format($q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_admin_a2',%L,%L,%L,array['e'],array['o'])$q$,mt.id('tk2'),(mt.m('tk2')).version,mt.cv(v_conn)),'55000','share_revoked');
  perform studio.studio_trends_share_connection('mon-est-a','estio','mn_admin_a',v_conn,true);
  perform mt.eq('start with a share', (mt.start('tk2','mn_admin_a2')->>'status'), 'active');
  run := mt.arm('tk2');
  perform mt.eq('the run starts with the share', (select started_by from studio.studio_trends_monitors where id=mt.id('tk2')), 'mn_admin_a2');
  -- The share row is revoked without the hook (an owner or a race): the fence refuses the write.
  update studio.studio_trends_connection_shares set revoked_at=now() where connection_id=v_conn and location_id='mon-est-a' and revoked_at is null;
  perform mt.err('commit: share revoked', format($q$select mt.raw_commit(%L)$q$,run),'42501','share_revoked');
  update studio.studio_trends_connection_shares set revoked_at=null where connection_id=v_conn and location_id='mon-est-a';
  perform mt.eq('the share is back: the write works', (mt.raw_commit(run)->>'outcome'), 'committed');
  perform mt.complete(run);
  -- Removing the share goes through the T1 command, and its hook: every monitor of the Location on that connection is paused.
  run := mt.arm('tk2');
  run2 := mt.arm('tk1');
  r := studio.studio_trends_share_connection('mon-est-a','estio','mn_admin_a',v_conn,false);
  perform mt.eq('unshared', r->>'changed', 'true');
  perform mt.eq('both monitors paused with the reason', mt.status('tk1')||'|'||mt.reason('tk1')||'|'||mt.status('tk2')||'|'||mt.reason('tk2'), 'paused|connection_revoked|paused|connection_revoked');
  perform mt.eq('running runs cancelled', (select string_agg(status,',' order by status) from studio.studio_trends_monitor_runs where id in (run,run2)), 'cancelled,cancelled');
  perform mt.err('the cancelled run cannot write', format($q$select mt.raw_commit(%L)$q$,run),'42501','run_not_active');
  perform mt.err('resume after the share is gone', format($q$select studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a2',%L,null)$q$,mt.id('tk2')),'55000','share_revoked');
  -- Share again, start again; then clear the whole connection: both pause in every Location.
  perform studio.studio_trends_share_connection('mon-est-a','estio','mn_admin_a',v_conn,true);
  perform mt.start('tk1'); perform mt.start('tk2','mn_admin_a2');
  run := mt.arm('tk1');
  r := studio.platform_trends_clear_connection('estio','mn_admin_a','tiktok');
  perform mt.eq('connection cleared', (r->>'cleared')||'|'||(r->>'sharesRevoked'), 'true|1');
  perform mt.eq('both paused again', mt.status('tk1')||'|'||mt.reason('tk1')||'|'||mt.status('tk2')||'|'||mt.reason('tk2'), 'paused|connection_revoked|paused|connection_revoked');
  perform mt.err('commit after the connection is gone', format($q$select mt.raw_commit(%L)$q$,run),'42501','run_not_active');
  perform mt.err('resume without a connection', format($q$select studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a',%L,null)$q$,mt.id('tk1')),'55000','connection_unavailable');
  perform mt.err('start without a connection', format($q$select studio.studio_trends_monitor_start('mon-est-a','estio','mn_admin_a',%L,%L,%L,array['e'],array['o'])$q$,mt.id('tk1'),(mt.m('tk1')).version,gen_random_uuid()),'55000','connection_unavailable');
  perform mt.eq('claims skip them', jsonb_array_length(mt.claim()->'claimed')::text, '0');
  -- The connection vanishes without the hook (a direct row change): the claim and the fence notice.
  perform mt.eq('reconnect', mt.connect('mn_admin_a','tiktok',3,array['tiktok_user'])::text, 'true');
  perform mt.start('tk1');
  run := mt.arm('tk1');
  update studio.platform_trends_connections set status='needs_reconnect' where app='estio' and clerk_user_id='mn_admin_a' and provider='tiktok';
  perform mt.err('commit: connection unavailable', format($q$select mt.raw_commit(%L)$q$,run),'42501','connection_unavailable');
  perform mt.fail(run,'connection_unavailable',false); perform mt.complete(run);
  perform mt.due('tk1');
  c := mt.claim();
  perform mt.eq('claim: connection unavailable pauses', (c->>'paused')||'|'||mt.reason('tk1'), '1|connection_revoked');
  update studio.platform_trends_connections set status='active' where app='estio' and clerk_user_id='mn_admin_a' and provider='tiktok';
end $$;

-- ---- 14. People's decisions are never overwritten by a monitor -------------------------------------------------------------------------------------
do $$
declare v_a uuid; v_b uuid; v_c uuid; r jsonb; run uuid; v_rec uuid; v_snap jsonb; v_before jsonb; n_cont int;
begin
  -- A: a pasted link with topic, language and market, shortlisted by a member.
  v_a := (studio.studio_trends_submit_link('mon-est-a','estio','mn_member_a',gen_random_uuid(),'paste','youtube','post','VIDMANUAL01','https://www.youtube.com/watch?v=VIDMANUAL01','https://www.youtube.com/watch?v=VIDMANUAL01','unknown',null,'t.manual.link.test','rentals','en','Paphos')->>'contenderId')::uuid;
  perform studio.studio_trends_decide('mon-est-a','estio','mn_member_a',v_a,'shortlist',1,null);
  -- B: a pasted link without a post id.
  v_b := (studio.studio_trends_submit_link('mon-est-a','estio','mn_member_a',gen_random_uuid(),'paste','youtube','post',null,'https://www.youtube.com/watch?v=VIDMANUAL02','https://www.youtube.com/watch?v=VIDMANUAL02','unknown',null,'t.manual.link.test','buyer costs','el','Limassol')->>'contenderId')::uuid;
  -- C: a pasted link that was imported into the Library.
  v_c := (studio.studio_trends_submit_link('mon-est-a','estio','mn_member_a',gen_random_uuid(),'paste','youtube','post','VIDMANUAL03','https://www.youtube.com/watch?v=VIDMANUAL03','https://www.youtube.com/watch?v=VIDMANUAL03','unknown',null,'t.manual.link.test',null,null,null)->>'contenderId')::uuid;
  r := studio.studio_trends_import_link('mon-est-a','estio','mn_member_a',v_c,1);
  v_rec := (r->>'recordId')::uuid;
  select to_jsonb(x) into v_snap from studio.studio_records x where location_id='mon-est-a' and id=v_rec;
  -- Inbox imports are phase 2 commands and do write Library records; from here every check is against this new baseline.
  update mt.baseline set counts=mt.counts();
  select count(*) into n_cont from studio.studio_trends_contenders;
  perform mt.due('yt11');
  r := mt.cycle('yt11', jsonb_build_array(mt.post('VIDMANUAL01',now()-interval '2 hours'), mt.post('VIDMANUAL02',now()-interval '2 hours'), mt.post('VIDMANUAL03',now()-interval '2 hours')),
     jsonb_build_array(mt.ob('VIDMANUAL01','views',11), mt.ob('VIDMANUAL02','views',12), mt.ob('VIDMANUAL03','views',13)), null);
  perform mt.eq('three known posts: no new contender', (r->>'postsNew')||'|'||(r->>'postsUpdated')||'|'||(r->>'postsConflicting')||'|'||(select count(*) from studio.studio_trends_contenders)::text, '0|3|0|'||n_cont);
  perform mt.eq('shortlisted by a person: state and version kept', (select state||rv.version from studio.studio_trends_reviews rv where contender_id=v_a), 'shortlisted2');
  perform mt.eq('topic, language and market kept', (select topic||'|'||language||'|'||market||'|'||provenance from studio.studio_trends_contenders where id=v_a), 'rentals|en|Paphos|manual_link');
  perform mt.eq('a link without id learns its post id', (select external_id||'|'||topic from studio.studio_trends_contenders where id=v_b), 'VIDMANUAL02|buyer costs');
  perform mt.eq('origins: the paste stays, a monitor origin is added', (select string_agg(origin,',' order by origin) from studio.studio_trends_origins where contender_id=v_a), 'monitor,paste');
  perform mt.eq('three observations stored', (select count(*) from studio.studio_trends_observations where contender_id in (v_a,v_b,v_c))::text, '3');
  perform mt.eq('the imported Library source is untouched', (select to_jsonb(x) from studio.studio_records x where location_id='mon-est-a' and id=v_rec)::text, v_snap::text);
  perform mt.eq('the imported contender keeps its state', (select state from studio.studio_trends_reviews where contender_id=v_c), 'imported');
  perform mt.eq('monitoring changed no Library record and no other job', mt.counts()::text, (select counts::text from mt.baseline));
  -- The same post id with another URL stays one contender.
  perform mt.due('yt11');
  r := mt.cycle('yt11', jsonb_build_array(mt.post('VIDMANUAL01',now()-interval '2 hours') || '{"canonicalUrl":"https://www.youtube.com/watch?v=VIDMANUAL99"}'), '[]', null);
  perform mt.eq('a known post id keeps its contender when the URL differs', (r->>'postsUpdated')||'|'||(select count(*) from studio.studio_trends_contenders where external_id='VIDMANUAL01'), '1|1');
  -- Removals reported by the provider: the post is marked removed, its open checks are missed, nothing is recorded as zero.
  run := mt.arm('yt11');
  r := mt.commit(run,'[]','[]',null,1,'{"removedExternalIds":["VIDOBSERV02","VIDNEVERSEEN"]}');
  perform mt.complete(run);
  perform mt.eq('removal counted for known posts only', r->>'removed', '1');
  perform mt.eq('the post is removed', (select visibility||'|'||(deleted_at_provider is not null) from studio.studio_trends_contenders where external_id='VIDOBSERV02'), 'removed|true');
  perform mt.eq('open checks of a removed post are missed', (select string_agg(distinct p.status,',') from studio.studio_trends_observation_plan p join studio.studio_trends_contenders c on c.location_id=p.location_id and c.id=p.contender_id where c.external_id='VIDOBSERV02'), 'missed');
  perform mt.eq('the post is not in the next due list', jsonb_array_length((mt.begin_run(mt.arm('yt11'))->'dueChecks'))::text, '0');
  perform mt.disarm('yt11');
end $$;

-- ---- 15. YouTube WebSub: subscriptions and notifications --------------------------------------------------------------------------------------------
do $$
declare m studio.studio_trends_monitors; r jsonb; v_cont int; v_obs int; v_due jsonb; v_midnight timestamptz:=((now() at time zone 'UTC')::date+1)::timestamp at time zone 'UTC'; run uuid;
begin
  perform mt.mk('yt9',9,'mn_admin_a',120,100);
  m := mt.m('yt9');
  perform mt.eq('subscription for a draft monitor is refused', studio.studio_trends_youtube_subscription_save('mon-est-a',mt.id('yt1_own'),'https://www.youtube.com/xml/feeds/videos.xml?channel_id='||mt.uc(1),mt.h(990),mt.cipher('s'),now()+interval '5 days','pending')::text, 'false');
  perform mt.err('subscription: past lease', format($q$select studio.studio_trends_youtube_subscription_save('mon-est-a',%L,'https://x.test/t',%L,%L::jsonb,now()-interval '1 day','pending')$q$,m.id,mt.h(900),mt.cipher('s')),'22023');
  perform mt.eq('subscription saved', studio.studio_trends_youtube_subscription_save('mon-est-a',m.id,'https://www.youtube.com/xml/feeds/videos.xml?channel_id='||mt.uc(9),mt.h(900),mt.cipher('s'),now()+interval '5 days','pending')::text, 'true');
  perform mt.eq('saving again updates the row', studio.studio_trends_youtube_subscription_save('mon-est-a',m.id,'https://www.youtube.com/xml/feeds/videos.xml?channel_id='||mt.uc(9),mt.h(900),mt.cipher('s2'),now()+interval '5 days','active')::text||'|'||(select count(*) from studio.studio_trends_youtube_subscriptions where monitor_id=m.id), 'true|1');
  perform mt.eq('lookup by token', (studio.studio_trends_youtube_subscription_lookup(mt.h(900))->>'monitorId')||'|'||(studio.studio_trends_youtube_subscription_lookup(mt.h(900))->>'status'), m.id||'|active');
  perform mt.eq('lookup of an unknown token', studio.studio_trends_youtube_subscription_lookup(mt.h(901))::text, 'null');
  select count(*) into v_cont from studio.studio_trends_contenders; select count(*) into v_obs from studio.studio_trends_observations;
  update studio.studio_trends_monitors set next_run_at=now()+interval '1 day' where id=m.id;
  perform mt.err('notification: malformed token', $q$select studio.studio_trends_record_youtube_notification('zz','VIDNOTIF001',now())$q$,'22023');
  perform mt.err('notification: malformed video id', format($q$select studio.studio_trends_record_youtube_notification(%L,'short',now())$q$,mt.h(900)),'22023');
  perform mt.err('notification: far future', format($q$select studio.studio_trends_record_youtube_notification(%L,'VIDNOTIF001',now()+interval '3 days')$q$,mt.h(900)),'22023');
  perform mt.eq('unknown token', studio.studio_trends_record_youtube_notification(mt.h(901),'VIDNOTIF001',now())->>'outcome', 'unknown_subscription');
  r := studio.studio_trends_record_youtube_notification(mt.h(900),'VIDNOTIF001',now());
  perform mt.eq('accepted: due in at least a minute', (r->>'outcome')||'|'||((select next_run_at from studio.studio_trends_monitors where id=m.id) = now()+interval '1 minute'), 'accepted|true');
  perform mt.eq('a duplicate is a no-op', studio.studio_trends_record_youtube_notification(mt.h(900),'VIDNOTIF001',now())->>'outcome', 'duplicate');
  perform mt.eq('a notification never writes contenders or observations', (select count(*) from studio.studio_trends_contenders)||'|'||(select count(*) from studio.studio_trends_observations), v_cont||'|'||v_obs);
  -- A notification never moves the run before the backoff.
  update studio.studio_trends_monitors set next_run_at=now()+interval '1 day', backoff_until=now()+interval '2 hours' where id=m.id;
  r := studio.studio_trends_record_youtube_notification(mt.h(900),'VIDNOTIF002',now());
  perform mt.eq('after the backoff', ((select next_run_at from studio.studio_trends_monitors where id=m.id) = now()+interval '2 hours')::text, 'true');
  -- A spent budget moves it to the next UTC day.
  update studio.studio_trends_monitors set next_run_at=now()+interval '3 days', backoff_until=null where id=m.id;
  insert into studio.studio_trends_budget_usage(location_id,day,budget_key,units) values ('mon-est-a',(now() at time zone 'UTC')::date,'monitor:'||m.id,100)
    on conflict (location_id,day,budget_key) do update set units=100;
  r := studio.studio_trends_record_youtube_notification(mt.h(900),'VIDNOTIF003',now());
  perform mt.eq('budget spent: next day', ((select next_run_at from studio.studio_trends_monitors where id=m.id) = v_midnight)::text, 'true');
  perform mt.reset('yt9');
  -- A storm of 30 notifications is counted once each and costs one row each.
  for i in 1..30 loop perform studio.studio_trends_record_youtube_notification(mt.h(900),'VIDSTORM'||lpad(i::text,3,'0'),now()); end loop;
  for i in 1..30 loop perform studio.studio_trends_record_youtube_notification(mt.h(900),'VIDSTORM'||lpad(i::text,3,'0'),now()); end loop;
  perform mt.eq('storm: one row per video', (select count(*) from studio.studio_trends_notifications where monitor_id=m.id)::text, '33');
  -- A lease that ended no longer counts.
  update studio.studio_trends_youtube_subscriptions set lease_expires_at=now()-interval '1 second' where monitor_id=m.id;
  perform mt.eq('expired lease: unknown', studio.studio_trends_record_youtube_notification(mt.h(900),'VIDLATE0001',now())->>'outcome', 'unknown_subscription');
  update studio.studio_trends_youtube_subscriptions set lease_expires_at=now()+interval '5 days' where monitor_id=m.id;
  -- What the worker should do next.
  select studio.studio_trends_youtube_subscriptions_due(now(),86400*6,50) into v_due;
  perform mt.eq('lease ends within six days: renew', (select x->>'action' from jsonb_array_elements(v_due) x where x->>'monitorId'=m.id::text), 'renew');
  perform mt.eq('an active YouTube monitor without a subscription: subscribe', (select x->>'action' from jsonb_array_elements(v_due) x where x->>'monitorId'=mt.id('yt11')::text), 'subscribe');
  select studio.studio_trends_youtube_subscriptions_due(now(),3600,50) into v_due;
  perform mt.eq('lease is long: nothing to do', (select count(*) from jsonb_array_elements(v_due) x where x->>'monitorId'=m.id::text)::text, '0');
  perform mt.err('due list: bad window', $q$select studio.studio_trends_youtube_subscriptions_due(now(),-1,50)$q$,'22023');
  -- A paused monitor: notifications are ignored, the subscription is to be ended.
  perform studio.studio_trends_monitor_pause('mon-est-a','estio','mn_admin_a',m.id,null);
  perform mt.eq('paused: inactive', studio.studio_trends_record_youtube_notification(mt.h(900),'VIDPAUSE001',now())->>'outcome', 'inactive');
  perform mt.eq('paused: unsubscribe', (select x->>'action' from jsonb_array_elements(studio.studio_trends_youtube_subscriptions_due(now(),3600,50)) x where x->>'monitorId'=m.id::text), 'unsubscribe');
  perform mt.eq('mark unsubscribed', studio.studio_trends_youtube_subscription_mark('mon-est-a',m.id,'expired',null,true)::text, 'true');
  perform mt.eq('nothing to unsubscribe any more', (select count(*) from jsonb_array_elements(studio.studio_trends_youtube_subscriptions_due(now(),3600,50)) x where x->>'monitorId'=m.id::text and x->>'action'='unsubscribe')::text, '0');
  perform mt.err('mark: bad status', format($q$select studio.studio_trends_youtube_subscription_mark('mon-est-a',%L,'bogus',null,false)$q$,m.id),'22023');
  perform mt.eq('mark of a missing subscription', studio.studio_trends_youtube_subscription_mark('mon-est-a',gen_random_uuid(),'active',null,false)::text, 'false');
  -- Disabled Location: notifications are ignored.
  perform mt.eq('resume', studio.studio_trends_monitor_resume('mon-est-a','estio','mn_admin_a',m.id,null)->>'status', 'active');
  perform studio.studio_trends_youtube_subscription_save('mon-est-a',m.id,'https://www.youtube.com/xml/feeds/videos.xml?channel_id='||mt.uc(9),mt.h(900),mt.cipher('s3'),now()+interval '5 days','active');
  perform studio.studio_trends_set_enabled('mon-est-a','estio','mn_admin_a',false,mt.settings_version('mon-est-a'));
  perform mt.eq('Trends off: inactive', studio.studio_trends_record_youtube_notification(mt.h(900),'VIDOFF00001',now())->>'outcome', 'inactive');
  perform studio.studio_trends_set_enabled('mon-est-a','estio','mn_admin_a',true,mt.settings_version('mon-est-a'));
  -- A run processes only the notifications it reconciled.
  update studio.studio_trends_monitors set next_run_at=now()+interval '1 day' where id=m.id;
  perform mt.eq('unprocessed notifications', (select count(*) > 0 from studio.studio_trends_notifications where monitor_id=m.id and processed_at is null)::text, 'true');
end $$;
-- Next transaction: the run is created after the notifications.
do $$
declare m studio.studio_trends_monitors:=mt.m('yt9'); run uuid;
begin
  run := mt.arm('yt9');
  perform mt.commit(run,'[]','[]',null,1,jsonb_build_object('notificationCutoff',now(),'notifiedVideoIds',
    (select jsonb_agg(video_id) from (select distinct video_id from studio.studio_trends_notifications
      where monitor_id=m.id and processed_at is null order by video_id limit 25) selected)));
  perform mt.complete(run);
  perform mt.eq('only the reconciled batch is processed', (select count(*) from studio.studio_trends_notifications where monitor_id=m.id and processed_at is null)::text, '8');
  perform mt.eq('pending notifications keep the monitor due soon', ((select next_run_at from studio.studio_trends_monitors where id=m.id) <= now()+interval '1 minute')::text, 'true');
  -- Revoke ends the subscription.
  perform studio.studio_trends_monitor_revoke('mon-est-a','estio','mn_admin_a',m.id,null);
  perform mt.eq('the subscription is revoked', (select status from studio.studio_trends_youtube_subscriptions where monitor_id=m.id), 'revoked');
  perform mt.eq('a revoked subscription is to be unsubscribed', (select x->>'action' from jsonb_array_elements(studio.studio_trends_youtube_subscriptions_due(now(),3600,50)) x where x->>'monitorId'=m.id::text), 'unsubscribe');
  perform mt.eq('and receives nothing', studio.studio_trends_record_youtube_notification(mt.h(900),'VIDAFTER001',now())->>'outcome', 'unknown_subscription');
end $$;

create function mt.series_n(p_filters jsonb, p_as_of timestamptz default now()+interval '1 minute') returns int language plpgsql as $$
declare n int;
begin
  select count(*) into n from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a',p_filters,p_as_of);
  return n;
exception when invalid_parameter_value then raise exception 'series_n failed for filters % as of %', p_filters, p_as_of; end $$;

-- ---- 16. Series for phase 4: no look-ahead, no expired or revoked data, filters ----------------------------------------------------------------------
do $$
declare v_all int; v_first timestamptz; v_last timestamptz; v_mid timestamptz; r jsonb; n int; v_id bigint; v_obs_at timestamptz; v_del timestamptz;
begin
  select count(*), min(observed_at), max(observed_at) into v_all, v_first, v_last from studio.studio_trends_observations;
  perform mt.eq('more than a handful of observations exist', (v_all > 10)::text, 'true');
  select count(*) into n from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{"limit":20000}',now()+interval '1 minute');
  perform mt.eq('a member reads every live observation', n::text, v_all::text);
  perform mt.eq('no look-ahead: before the first observation', mt.series_n('{}',v_first - interval '1 second')::text, '0');
  select min(observed_at) into v_mid from studio.studio_trends_observations where observed_at > v_first;
  perform mt.eq('no look-ahead: as-of cuts exactly', mt.series_n('{}',v_mid - interval '1 microsecond')::text,
    (select count(*) from studio.studio_trends_observations where observed_at <= v_mid - interval '1 microsecond')::text);
  perform mt.eq('no look-ahead: the whole series at the last moment', mt.series_n('{}',v_last)::text, v_all::text);
  -- Columns and order.
  perform mt.eq('columns', (select pg_get_function_result(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname='studio_trends_observation_series'),
    'TABLE(observation_id bigint, contender_id uuid, monitor_id uuid, platform text, format text, channel text, author text, metric text, definition text, "precision" text, state text, value numeric, observed_at timestamp with time zone, published_at timestamp with time zone, age_seconds bigint, checkpoint_hours integer, is_backfill boolean, evidence_id text)');
  perform mt.eq('ordered by contender, metric, time', (select bool_and(ok)::text from (select (contender_id, metric, observed_at, observation_id) >= lag((contender_id, metric, observed_at, observation_id)) over (order by ordinality) as ok
      from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{}',now()+interval '1 minute') with ordinality) z where ok is not null), 'true');
  -- Filters.
  perform mt.eq('filter platform', mt.series_n('{"platform":"youtube"}',now()+interval '1 minute')::text, v_all::text);
  perform mt.eq('filter platform: none', mt.series_n('{"platform":"tiktok"}',now()+interval '1 minute')::text, '0');
  perform mt.eq('filter metric', mt.series_n('{"metric":"likes"}',now()+interval '1 minute')::text,
    (select count(*) from studio.studio_trends_observations where metric='likes')::text);
  perform mt.eq('filter monitor', mt.series_n(jsonb_build_object('monitorId',mt.id('yt11')),now()+interval '1 minute')::text,
    (select count(*) from studio.studio_trends_observations where monitor_id=mt.id('yt11'))::text);
  perform mt.eq('filter channel', mt.series_n(jsonb_build_object('channel',mt.uc(11)),now()+interval '1 minute')::text,
    (select count(*) from studio.studio_trends_observations where monitor_id=mt.id('yt11'))::text);
  perform mt.eq('filter checkpoint', mt.series_n('{"checkpointHours":6}',now()+interval '1 minute')::text,
    (select count(*) from studio.studio_trends_observations where checkpoint_hours=6)::text);
  perform mt.eq('filter backfill', mt.series_n('{"backfill":true}',now()+interval '1 minute')::text||'|'||mt.series_n('{"backfill":false}',now()+interval '1 minute'),
    (select count(*) from studio.studio_trends_observations where is_backfill)::text||'|'||(select count(*) from studio.studio_trends_observations where not is_backfill)::text);
  perform mt.eq('filter limit', mt.series_n('{"limit":3}',now()+interval '1 minute')::text, '3');
  perform mt.eq('filter since and until', mt.series_n(jsonb_build_object('since',v_first,'until',v_first),now()+interval '1 minute')::text,
    (select count(*) from studio.studio_trends_observations where observed_at=v_first)::text);
  perform mt.eq('hidden and unavailable counts are NULL, never zero', (select count(*)||'|'||count(value) from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{}',now()+interval '1 minute') where state<>'observed')||'', (select count(*)||'|0' from studio.studio_trends_observations where state<>'observed'));
  perform mt.err('bad filter: platform', $q$select * from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{"platform":"myspace"}',now())$q$,'22023','invalid_filters');
  perform mt.err('bad filter: limit', $q$select * from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{"limit":0}',now())$q$,'22023','invalid_filters');
  perform mt.err('bad filter: uuid', $q$select * from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{"monitorId":"nope"}',now())$q$,'22023','invalid_filters');
  perform mt.err('bad filter: null as-of', $q$select * from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{}',null)$q$,'22023','invalid_filters');
  perform mt.err('another Location sees nothing: denied', $q$select * from studio.studio_trends_observation_series('mon-est-a','estio','mn_admin_b','{}',now())$q$,'42501');
  -- An expired observation is invisible before the purge runs.
  select o.id into v_id from studio.studio_trends_observations o where o.metric='likes' and state='observed' limit 1;
  select observed_at, delete_by into v_obs_at, v_del from studio.studio_trends_observations where id=v_id;
  update studio.studio_trends_observations set observed_at=now() - interval '2 seconds', delete_by=now() - interval '1 second' where id=v_id;
  perform mt.eq('an expired observation is excluded', mt.series_n('{}',now()+interval '1 minute')::text, (v_all-1)::text);
  update studio.studio_trends_observations set observed_at=v_obs_at, delete_by=v_del where id=v_id;
  -- Revoking a monitor closes every consent and hides the history it collected.
  perform mt.mk('yt12',12);
  perform mt.due('yt12');
  perform mt.cycle('yt12', jsonb_build_array(mt.post('VIDREVOKE01',now()-interval '90 minutes')), jsonb_build_array(mt.ob('VIDREVOKE01','views',5)), null);
  perform mt.eq('the new monitor''s data is visible', mt.series_n(jsonb_build_object('monitorId',mt.id('yt12')),now()+interval '1 minute')::text, '1');
  perform studio.studio_trends_monitor_pause('mon-est-a','estio','mn_admin_a',mt.id('yt12'),null);
  perform mt.start('yt12','mn_admin_a');
  perform mt.eq('two consent versions precede revocation', (select count(*) from studio.studio_trends_monitor_consents where monitor_id=mt.id('yt12') and revoked_at is null)::text, '2');
  perform studio.studio_trends_monitor_revoke('mon-est-a','estio','mn_admin_a',mt.id('yt12'),null);
  perform mt.eq('after revoke: hidden from the series', mt.series_n(jsonb_build_object('monitorId',mt.id('yt12')),now()+interval '1 minute')::text, '0');
  perform mt.eq('after revoke: the rows are still stored until they expire', (select count(*) from studio.studio_trends_observations where monitor_id=mt.id('yt12'))::text, '1');
  -- Trends off: the series is closed.
  perform studio.studio_trends_set_enabled('mon-est-a','estio','mn_admin_a',false,mt.settings_version('mon-est-a'));
  perform mt.err('series while disabled', $q$select * from studio.studio_trends_observation_series('mon-est-a','estio','mn_member_a','{}',now())$q$,'55000','trends_disabled');
  perform studio.studio_trends_set_enabled('mon-est-a','estio','mn_admin_a',true,mt.settings_version('mon-est-a'));
end $$;

-- ---- 17. Retention: runs whatever the monitor and the switch say ------------------------------------------------------------------------------------
do $$
declare r jsonb; v_late timestamptz:=now()+interval '40 days'; v_lib int; v_manual uuid; v_imp uuid; v_short uuid; v_dis uuid; v_before jsonb; v_obs int; v_cont_mon int;
begin
  select id into v_short from studio.studio_trends_contenders where external_id='VIDBBBBBBB2';
  select id into v_dis from studio.studio_trends_contenders where external_id='VIDFFFFFFF6';
  select id into v_manual from studio.studio_trends_contenders where external_id='VIDMANUAL02';
  select id into v_imp from studio.studio_trends_contenders where external_id='VIDMANUAL03';
  perform studio.studio_trends_decide('mon-est-a','estio','mn_member_a',v_short,'shortlist',1,null);
  perform studio.studio_trends_decide('mon-est-a','estio','mn_member_a',v_dis,'dismiss',1,'off_topic');
  select count(*) into v_lib from studio.studio_records;
  perform mt.err('purge: bad limit', $q$select studio.studio_trends_purge_expired(now(),0)$q$,'22023');
  perform mt.err('purge: null time', $q$select studio.studio_trends_purge_expired(null,10)$q$,'22023');
  -- Nothing has expired yet; windows that closed are missed.
  r := mt.act('purge soon', 'studio.studio_trends_purge_expired(now()+interval ''2 days'',1000)');
  perform mt.eq('nothing deleted early', (r->>'observationsDeleted')||'|'||(r->>'displayCleared')||'|'||(r->>'contendersDeleted'), '0|0|0');
  perform mt.eq('closed windows are missed', ((r->>'planMissed')::int > 0)::text, 'true');
  perform mt.eq('no planned row is overdue after the purge', (select count(*) from studio.studio_trends_observation_plan where status='planned' and window_end < now()+interval '2 days')::text, '0');
  select count(*) into v_obs from studio.studio_trends_observations;
end $$;

do $$
declare r jsonb; v_late timestamptz:=now()+interval '40 days'; v_lib int; v_obs int; v_known int; v_cont_before int; v_short uuid; v_imp uuid; v_man1 uuid; v_man2 uuid; v_before jsonb;
begin
  select id into v_short from studio.studio_trends_contenders where external_id='VIDBBBBBBB2';
  select id into v_man1 from studio.studio_trends_contenders where external_id='VIDMANUAL01';
  select id into v_man2 from studio.studio_trends_contenders where external_id='VIDMANUAL02';
  select id into v_imp from studio.studio_trends_contenders where external_id='VIDMANUAL03';
  select count(*) into v_obs from studio.studio_trends_observations;
  select count(*) into v_cont_before from studio.studio_trends_contenders where provenance='scheduled_monitor';
  -- Every step is limited by the batch size.
  r := studio.studio_trends_purge_expired(v_late,1);
  perform mt.eq('limit 1: one observation', (r->>'observationsDeleted')||'|'||((select count(*) from studio.studio_trends_observations) <= v_obs-1), '1|true');
  perform mt.eq('limit 1: at most one display and one contender', ((r->>'displayCleared')::int <= 1 and (r->>'contendersDeleted')::int <= 1)::text, 'true');
  -- Trends off and monitors stopped: retention still runs.
  perform studio.studio_trends_set_enabled('mon-est-a','estio','mn_admin_a',false,mt.settings_version('mon-est-a'));
  update studio.studio_trends_monitors set status='paused', status_reason='test' where status='active';
  select count(*) into v_lib from studio.studio_records;
  r := studio.studio_trends_purge_expired(v_late,5000);
  perform mt.eq('all expired observations are gone', (select count(*) from studio.studio_trends_observations)::text, '0');
  perform mt.eq('display fields are cleared', (select count(*) from studio.studio_trends_contenders where display_fields is not null)::text, '0');
  perform mt.eq('notifications and old usage are removed', ((r->>'notificationsDeleted')::int > 0 and (r->>'usageDeleted')::int > 0)::text, 'true');
  perform mt.eq('no planned check is left overdue', (select count(*) from studio.studio_trends_observation_plan where status='planned' and window_end < v_late)::text, '0');
  -- What a person decided survives.
  perform mt.eq('the shortlisted post stays', (select state from studio.studio_trends_reviews where contender_id=v_short), 'shortlisted');
  perform mt.eq('expired provider metadata is removed from the retained link',
    (select (author is null and author_external_id is null and published_at is null and format='unknown')::text
      from studio.studio_trends_contenders where id=v_short), 'true');
  perform mt.eq('the pasted links stay', (select count(*) from studio.studio_trends_contenders where id in (v_man1,v_man2,v_imp))::text, '3');
  perform mt.eq('the imported one stays imported', (select state from studio.studio_trends_reviews where contender_id=v_imp), 'imported');
  perform mt.eq('only the shortlisted monitor contender remains', (select count(*) from studio.studio_trends_contenders where provenance='scheduled_monitor')::text, '1');
  perform mt.eq('monitor-only contenders that nobody decided on or dismissed are removed with their rows',
    (select count(*) from studio.studio_trends_reviews rv where not exists (select 1 from studio.studio_trends_contenders c where c.location_id=rv.location_id and c.id=rv.contender_id))::text||'|'||
    (select count(*) from studio.studio_trends_contender_aliases a where not exists (select 1 from studio.studio_trends_contenders c where c.location_id=a.location_id and c.id=a.contender_id))::text, '0|0');
  perform mt.eq('Library records were not touched', (select count(*) from studio.studio_records)::text, v_lib::text);
  perform mt.eq('a repeat purge finds nothing', (studio.studio_trends_purge_expired(v_late,5000))::text, (select jsonb_build_object('planMissed',0,'observationsDeleted',0,'displayCleared',0,'contendersDeleted',0,'notificationsDeleted',0,'usageDeleted',0,'runsDeleted',0)::text));
  r := studio.studio_trends_purge_expired(now()+interval '100 days',5000);
  perform mt.eq('runs older than 90 days are removed', ((r->>'runsDeleted')::int > 0)::text, 'true');
  perform studio.studio_trends_set_enabled('mon-est-a','estio','mn_admin_a',true,mt.settings_version('mon-est-a'));
  perform mt.eq('no job was touched by retention', (select count(*) from studio.studio_jobs where kind='studio.trends_monitor' and status not in ('succeeded','running','cancelled','queued','failed'))::text, '0');
end $$;

-- ---- 18. YouTube profile connection: removing it pauses the monitors that used it ------------------------------------------------------------------
do $$
declare m studio.studio_trends_monitors; v_conn text:='google_youtube:estio:mn_admin_a'; v_id uuid; run uuid;
begin
  update studio.studio_trends_monitors set status='paused', status_reason='test' where status='active';
  m := mt.m('yt1_own');
  perform studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',m.id,m.version,mt.ch(1),'youtube','youtube_channel','own_account',mt.uc(1),v_conn,array['title','views'],null,null,null,60,100);
  perform mt.eq('a YouTube own-account monitor starts on the profile connection', mt.start('yt1_own')->>'status', 'active');
  perform studio.studio_trends_share_connection('mon-est-a','estio','mn_admin_a',v_conn,true);
  run := mt.arm('yt1_own');
  delete from studio.platform_google_youtube_connections where app='estio' and clerk_user_id='mn_admin_a';
  perform mt.eq('profile connection removed: paused with the reason', mt.status('yt1_own')||'|'||mt.reason('yt1_own'), 'paused|connection_revoked');
  perform mt.eq('and its running run is cancelled', (select status from studio.studio_trends_monitor_runs where id=run), 'cancelled');
end $$;

-- ---- 19. Over the whole run -----------------------------------------------------------------------------------------------------------------------
do $$
declare v_base jsonb:=(select counts from mt.baseline); v_names text;
begin
  perform mt.eq('no Library record, no other job and no notice was written by monitoring', mt.counts()::text, v_base::text);
  perform mt.eq('every Trends job is a Trends job: no AI route, ids only',
    (select count(*) from studio.studio_jobs where kind='studio.trends_monitor' and (route is not null or payload ?| array['url','token','secret','accessToken','refreshToken','cursor','text']
       or (select count(*) from jsonb_object_keys(payload)) <> 2))::text, '0');
  perform mt.eq('the job queue never saw a Trends consent or cursor', (select count(*) from studio.studio_jobs where kind='studio.trends_monitor' and payload::text ~* '(cipher|secret|token|cursor)')::text, '0');
  perform mt.eq('at most one live run per monitor', (select count(*) from (select monitor_id from studio.studio_trends_monitor_runs where status in ('queued','running') group by monitor_id having count(*)>1) x)::text, '0');
  -- Privileges: nothing is open to PUBLIC; service_role holds the monitoring commands and none of the helpers.
  -- Only the functions of the monitoring migration: a cluster restored from a no-privileges dump holds earlier ones with default grants.
  perform mt.eq('public cannot execute any monitoring function', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='studio' and p.proname = any (string_to_array('studio_trends_admin_ok,studio_trends_before_request,studio_trends_begin_run,studio_trends_budget_settle,studio_trends_cancel_runs,studio_trends_claim_due_monitors,studio_trends_commit_page,studio_trends_connection_usable,studio_trends_connection_version,studio_trends_connections_revoked,studio_trends_consents_append_only,studio_trends_dispatch_denied,studio_trends_fail_run,studio_trends_fence_authority,studio_trends_fence_lock,studio_trends_monitor_list,studio_trends_monitor_pause,studio_trends_monitor_refresh,studio_trends_monitor_resume,studio_trends_monitor_revoke,studio_trends_monitor_save,studio_trends_monitor_start,studio_trends_observation_series,studio_trends_provider_of,studio_trends_purge_expired,studio_trends_record_youtube_notification,studio_trends_set_preferences,studio_trends_text_list_ok,studio_trends_try_timestamptz,studio_trends_usage_add,studio_trends_min_daily_budget,studio_trends_youtube_subscription_lookup,studio_trends_youtube_subscription_mark,studio_trends_youtube_subscription_save,studio_trends_youtube_subscriptions_due',','))
      and has_function_privilege('public',p.oid,'execute'))::text, '0');
  if exists (select 1 from pg_roles where rolname='service_role') then
    select string_agg(p.proname,',' order by p.proname) into v_names from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='studio' and p.proname like 'studio\_trends\_%' and has_function_privilege('service_role',p.oid,'execute')
        and p.proname not in ('studio_trends_decide','studio_trends_import_link','studio_trends_mark_seen','studio_trends_set_enabled','studio_trends_submit_link',
          'studio_trends_share_connection','studio_trends_connection_shared_locations');
    perform mt.eq('service_role monitoring commands', v_names,
      'studio_trends_before_request,studio_trends_begin_run,studio_trends_claim_due_monitors,studio_trends_commit_page,studio_trends_dispatch_denied,studio_trends_fail_run,studio_trends_monitor_list,'
      ||'studio_trends_monitor_pause,studio_trends_monitor_refresh,studio_trends_monitor_resume,studio_trends_monitor_revoke,studio_trends_monitor_save,studio_trends_monitor_start,'
      ||'studio_trends_observation_series,studio_trends_purge_expired,studio_trends_record_youtube_notification,studio_trends_set_preferences,'
      ||'studio_trends_youtube_subscription_lookup,studio_trends_youtube_subscription_mark,studio_trends_youtube_subscription_save,studio_trends_youtube_subscriptions_due');
    perform mt.eq('the replaced hook is not a service_role command', has_function_privilege('service_role','studio.studio_trends_connections_revoked(text,text,text[])','execute')::text, 'false');
  end if;
  perform mt.eq('no legacy role holds a table privilege', (select count(*) from information_schema.role_table_grants
    where table_schema='studio' and table_name like 'studio\_trends\_%' and grantee in ('anon','authenticated','service_role','PUBLIC'))::text, '0');
  perform mt.eq('new Trends tables have row security off but no grants, and every one is tenant-keyed', (select count(*) from information_schema.columns c where c.table_schema='studio'
    and c.table_name in ('studio_trends_monitors','studio_trends_monitor_consents','studio_trends_monitor_cursors','studio_trends_monitor_runs','studio_trends_budget_usage','studio_trends_observations',
      'studio_trends_observation_plan','studio_trends_youtube_subscriptions','studio_trends_notifications') and c.column_name='location_id')::text, '9');
end $$;


-- ---- 20. The real Knowledge v2 erasure guard (KW010) against the phase 2 import --------------------------------------------------------------------
-- Recorded behaviour: the guard fences the erased Library record id, not the URL. Trends keeps the review row, drops the source link, and a new
-- import of the same link creates a new source with a new id. Monitoring jobs carry no Knowledge ids, so the guard never touches them.
do $$
declare c uuid; r jsonb; v_rec uuid; v_prev jsonb; v_stamp text; v_new uuid;
begin
  c := (studio.studio_trends_submit_link('mon-est-a','estio','mn_member_a',gen_random_uuid(),'paste','youtube','post','VIDKWTEST01','https://www.youtube.com/watch?v=VIDKWTEST01','https://www.youtube.com/watch?v=VIDKWTEST01','unknown',null,'t.manual.link.test',null,null,null)->>'contenderId')::uuid;
  r := studio.studio_trends_import_link('mon-est-a','estio','mn_member_a',c,1);
  v_rec := (r->>'recordId')::uuid;
  v_prev := studio.studio_preview_knowledge_erasure('mon-est-a','estio','mn_admin_a','library',v_rec);
  r := studio.studio_request_knowledge_erasure('mon-est-a','estio','mn_admin_a','22222222-2222-4222-8222-222222222222','library',v_rec,(v_prev->>'version')::int,v_prev->>'stamp');
  perform mt.eq('erasure accepted', r->>'outcome', 'accepted');
  perform studio.studio_mark_knowledge_erasure_journal('mon-est-a','22222222-2222-4222-8222-222222222222',1,repeat('a',64));
end $$;
do $$
declare c uuid:=(select id from studio.studio_trends_contenders where external_id='VIDKWTEST01' and location_id='mon-est-a'); v_old uuid; r jsonb; run uuid;
begin
  select original_id into v_old from studio.studio_knowledge_erasure_requests where id='22222222-2222-4222-8222-222222222222';
  perform mt.eq('the source is erased', (select count(*) from studio.studio_records where location_id='mon-est-a' and id=v_old)::text, '0');
  perform mt.eq('the contender keeps its review row, without the source link', (select state||'|'||(source_record_id is null) from studio.studio_trends_reviews where contender_id=c), 'imported|true');
  perform mt.err('the erased record id cannot be registered again', format($q$select studio.studio_save_record('mon-est-a',%L,'reference','again','{}'::jsonb,0,'mn_member_a')$q$,v_old),'KW010');
  r := studio.studio_trends_import_link('mon-est-a','estio','mn_member_a',c,(select version from studio.studio_trends_reviews where contender_id=c));
  perform mt.eq('a new import of the same link makes a new source', ((r->>'recordId')::uuid <> v_old)||'|'||(r->>'reused'), 'true|false');
  -- Monitoring jobs hold run and monitor ids only, so the job guard never matches them.
  perform mt.mk('yt14',8,'mn_admin_a',60,100);
  run := mt.arm('yt14');
  perform mt.eq('a Trends job is not fenced by erasure ids', (select status from studio.studio_jobs where id=(select job_id from studio.studio_trends_monitor_runs where id=run)), 'running');
  perform mt.disarm('yt14');
end $$;

-- ---- 21. T4 follow-ups: a gone target pauses, a budget below one run is refused, a provider-wide cap covers every Location -------------------------
create function mt.used_app(p_key text) returns int language sql as $$
  select coalesce((select units from studio.studio_trends_app_usage where day=(now() at time zone 'UTC')::date and budget_key=p_key),0) $$;
do $$
declare run uuid; r jsonb; c jsonb; m studio.studio_trends_monitors;
begin
  -- (a) A whole-target not_found (a deleted channel or account) pauses the monitor instead of retrying every cadence.
  perform mt.save_yt('nf1',2,'mn_admin_a','own_account'); perform mt.start('nf1');
  run := mt.arm('nf1');
  r := mt.fail(run,'not_found',false,null,1); perform mt.complete(run);
  m := mt.m('nf1');
  perform mt.eq('not_found pauses with target_not_found', (r->>'paused')||'|'||(r->>'pauseReason')||'|'||m.status||'|'||m.status_reason||'|'||m.last_error_code, 'true|target_not_found|paused|target_not_found|not_found');
  perform mt.eq('no backoff is needed: it is simply not claimed', (m.backoff_until is null)||'|'||(select count(*) from studio.studio_trends_monitor_runs where monitor_id=m.id and status in ('queued','running')), 'true|0');
  perform mt.due('nf1');
  perform mt.eq('a paused monitor is not claimed', jsonb_array_length(mt.claim()->'claimed')::text, '0');
  perform mt.start('nf1');
  run := mt.arm('nf1');
  r := mt.fail(run,'not_found',false,null,0,'channel_gone'); perform mt.complete(run);
  perform mt.eq('an explicit pause reason wins', (r->>'pauseReason')||'|'||mt.reason('nf1'), 'channel_gone|channel_gone');
  -- A removed post is not a failure: the run commits and the monitor stays active.
  perform mt.start('nf1');
  run := mt.arm('nf1');
  perform mt.commit(run,'[]','[]',null,1,'{"removedExternalIds":["VIDGONE0001"],"hiddenCount":0,"missingCount":0,"droppedFields":[]}'::jsonb); perform mt.complete(run);
  perform mt.eq('a removed post keeps the monitor active', mt.status('nf1'), 'active');
  perform mt.disarm('nf1');
  update studio.studio_trends_monitors set status='paused', status_reason='test_done' where id=mt.id('nf1');
end $$;

do $$
declare c jsonb; m studio.studio_trends_monitors; r jsonb;
begin
  -- (c) The daily budget must cover base discovery. Refused with a clear error at draft and at start; the claim pauses a legacy row.
  perform mt.eq('discovery minimums are platform-specific',
    studio.studio_trends_min_daily_budget('youtube','own_account')||'|'||
    studio.studio_trends_min_daily_budget('facebook','own_account')||'|'||
    studio.studio_trends_min_daily_budget('instagram','own_account'), '3|2|1');
  perform mt.err('draft with a budget of 2',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',null,null,%L,'youtube','youtube_channel','own_account',%L,null,null,null,null,null,60,2)$q$,mt.ch(3),mt.uc(3)),
    '22023','daily_budget_too_low','{"minimum":3,"given":2}'::jsonb);
  perform mt.eq('a budget of 3 is accepted', (mt.save_yt('nf2',3,'mn_admin_a','own_account',null,array['title','views'],60,3)->>'status'), 'draft');
  perform mt.err('update of a draft below the minimum',format($q$select studio.studio_trends_monitor_save('mon-est-a','estio','mn_admin_a',%L,%L,%L,'youtube','youtube_channel','own_account',%L,null,null,null,null,null,60,2)$q$,
    mt.id('nf2'),(mt.m('nf2')).version,mt.ch(3),mt.uc(3)),'22023','daily_budget_too_low');
  update studio.studio_trends_monitors set daily_call_budget=2 where id=mt.id('nf2');
  perform mt.err('start refuses a budget below one run',format($q$select mt.start('nf2')$q$),'22023','daily_budget_too_low');
  update studio.studio_trends_monitors set daily_call_budget=4 where id=mt.id('nf2');
  perform mt.start('nf2');
  -- A row that predates the minimum can never be claimed: the claim pauses it with a reason.
  update studio.studio_trends_monitors set daily_call_budget=1 where id=mt.id('nf2');
  perform mt.due('nf2');
  c := mt.claim(now(),50,mt.caps(1000,1000,2));
  m := mt.m('nf2');
  perform mt.eq('the claim pauses a monitor that cannot run', (c->>'paused')||'|'||jsonb_array_length(c->'claimed')||'|'||m.status||'|'||m.status_reason, '1|0|paused|daily_budget_too_low');
end $$;

do $$
declare run uuid; c jsonb; m studio.studio_trends_monitors; v_day date:=(now() at time zone 'UTC')::date; v_loc int:=mt.used('location:google');
begin
  -- (b) A provider-wide daily cap of the app, summed over every Location. Tenant keys keep their composite key and Location foreign key.
  perform mt.eq('the app usage table has no Location column and the tenant table keeps its foreign key',
    (select count(*) from information_schema.columns where table_schema='studio' and table_name='studio_trends_app_usage' and column_name='location_id')||'|'||
    (select count(*) from pg_constraint where conrelid='studio.studio_trends_budget_usage'::regclass and contype='f')||'|'||
    (select count(*) from pg_constraint where conrelid='studio.studio_trends_budget_usage'::regclass and contype='p'), '0|1|1');
  perform mt.err('an app key outside the pattern is refused', format($q$insert into studio.studio_trends_app_usage values (%L,'global:other:google',1)$q$,v_day),'23514');
  perform mt.save_yt('nf4',5,'mn_admin_a','own_account'); perform mt.start('nf4');
  m := mt.m('nf4');
  -- Other Locations already used 9 of 10 today (Substo's key is separate and must not count).
  insert into studio.studio_trends_app_usage(day,budget_key,units) values (v_day,'global:estio:google',9),(v_day,'global:substo:google',1000)
    on conflict (day,budget_key) do update set units=excluded.units;
  perform mt.due('nf4');
  c := mt.claim(now(),50,mt.caps(1000,1000,2,10));
  perform mt.eq('app cap below the reservation: skipped', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|1');
  perform mt.eq('nothing reserved on any key', mt.used_app('global:estio:google')||'|'||mt.used('monitor:'||m.id)||'|'||mt.used('location:google'), '9|0|'||v_loc);
  perform mt.due('nf4');
  c := mt.claim(now(),50,jsonb_set(mt.caps(),'{appDaily}','{}'::jsonb));
  perform mt.eq('a missing app cap is a zero cap', jsonb_array_length(c->'claimed')||'|'||(c->>'skipped_budget'), '0|1');
  -- Exactly the room that is left: claimed, reserved on the global key, and the run remembers the cap.
  run := mt.arm('nf4', mt.caps(1000,1000,1,10));
  perform mt.eq('reserved on the app key', mt.used_app('global:estio:google')||'|'||mt.used_app('global:substo:google'), '10|1000');
  perform mt.eq('the run names the app key', (select (x->>'cap') from studio.studio_trends_monitor_runs r, jsonb_array_elements(r.budget_keys) x where r.id=run and x->>'key'='global:estio:google'), '10');
  -- Commit settles against the app cap: another Location spent the rest while this run was open.
  update studio.studio_trends_app_usage set units=10 where day=v_day and budget_key='global:estio:google';
  perform mt.err('commit above the app cap', format($q$select mt.raw_commit(%L,null,null,3)$q$,run), 'TR002', 'budget_exhausted');
  perform mt.eq('the failed commit changed nothing', mt.used_app('global:estio:google')||'|'||(select status from studio.studio_trends_monitor_runs where id=run), '10|running');
  perform mt.commit(run,'[]','[]',null,1); perform mt.complete(run);
  perform mt.eq('a commit within the reservation is allowed', mt.used_app('global:estio:google')::text, '10');
  -- A cancelled queued run refunds the app key too; a failure settles without enforcing.
  perform mt.due('nf4');
  c := mt.claim(now(),50,mt.caps(1000,1000,1,11));
  perform mt.eq('claimed with the new room', jsonb_array_length(c->'claimed')::text, '1');
  perform mt.eq('reserved', mt.used_app('global:estio:google')::text, '11');
  perform mt.disarm('nf4');
  perform mt.eq('refunded on the app key', mt.used_app('global:estio:google')::text, '10');
  -- Retention of the app usage rows: older than eight days is purged with the tenant rows.
  insert into studio.studio_trends_app_usage(day,budget_key,units) values (v_day-20,'global:estio:meta',5);
  perform studio.studio_trends_purge_expired(now(),100);
  perform mt.eq('old app usage is purged', (select count(*) from studio.studio_trends_app_usage where day < v_day-8)::text, '0');
  update studio.studio_trends_monitors set status='paused', status_reason='test_done' where id=mt.id('nf4');
end $$;

-- An interrupted attempt keeps the requests it already started. A new attempt cannot spend them again.
do $$
declare m studio.studio_trends_monitors; run uuid; l mt.leases;
begin
  perform mt.start('nf4');
  perform mt.reset('nf4');
  m := mt.m('nf4');
  run := mt.arm('nf4',mt.caps(1000,1000,3));
  l := mt.lease(run);
  perform mt.eq('first outbound request is permitted', studio.studio_trends_before_request(m.location_id,run,l.job_id,l.worker,l.token,true)::text, 'true');
  perform mt.eq('an OAuth refresh uses no project units', studio.studio_trends_before_request(m.location_id,run,l.job_id,l.worker,l.token,false)::text, 'true');
  perform mt.begin_run(run);
  perform mt.eq('the retry still sees its consumed unit', (select calls_used from studio.studio_trends_monitor_runs where id=run)::text, '1');
  perform studio.studio_trends_before_request(m.location_id,run,l.job_id,l.worker,l.token,true);
  perform studio.studio_trends_before_request(m.location_id,run,l.job_id,l.worker,l.token,true);
  perform mt.err('retry cannot exceed its reservation', format($q$select studio.studio_trends_before_request(%L,%L,%L,%L,%L,true)$q$,
    m.location_id,run,l.job_id,l.worker,l.token),'TR002','budget_exhausted');
  perform mt.fail(run,'budget_exhausted',false,null,0);
  perform mt.complete(run);
  perform mt.eq('the day ledger keeps all three charged units', mt.used('monitor:'||m.id)::text, '3');
end $$;

select 'Studio Trends monitoring SQL assertions passed' as result;
