-- Studio Trends review inbox: real SQL assertions. Every check raises on failure (psql runs with ON_ERROR_STOP).
-- Run after every Studio migration and trends-inbox-fixture.sql. No network, no providers, no production data.
create schema trends_test;

create function trends_test.eq(p_label text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'ASSERT FAILED [%]: got <%> want <%>', p_label, p_got, p_want; end if;
end $$;

-- Runs p_sql and requires it to fail with p_state (and optionally message text and the JSON in DETAIL).
create function trends_test.err(p_label text, p_sql text, p_state text, p_msg text default null, p_detail jsonb default null) returns void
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

-- What an action must not create: jobs, notices. Records move only where a test says so.
create function trends_test.counts() returns jsonb language sql as $$
  select jsonb_build_object('records',(select count(*) from studio.studio_records),'jobs',(select count(*) from studio.studio_jobs),
    'job_events',(select count(*) from studio.studio_job_events),'notices',(select count(*) from public."UserNotification"))
$$;

-- Runs one action (an SQL expression), checks the record delta and that no job, job event or notice appeared; returns the result as jsonb.
create function trends_test.act(p_label text, p_expr text, p_records int default 0) returns jsonb language plpgsql as $$
declare v_before jsonb:=trends_test.counts(); v_after jsonb; v_out jsonb;
begin
  execute 'select to_jsonb(' || p_expr || ')' into v_out;
  v_after:=trends_test.counts();
  perform trends_test.eq(p_label||' records', ((v_after->>'records')::int-(v_before->>'records')::int)::text, p_records::text);
  perform trends_test.eq(p_label||' jobs', v_after->>'jobs', v_before->>'jobs');
  perform trends_test.eq(p_label||' job events', v_after->>'job_events', v_before->>'job_events');
  perform trends_test.eq(p_label||' notices', v_after->>'notices', v_before->>'notices');
  return v_out;
end $$;

create table trends_test.ids (name text primary key, id uuid not null);
create table trends_test.baseline as select trends_test.counts() as counts;
create function trends_test.keep(p_name text, p_id uuid) returns uuid language sql as $$
  insert into trends_test.ids values (p_name, p_id) on conflict (name) do update set id=excluded.id returning id $$;
create function trends_test.id(p_name text) returns uuid language sql as $$ select id from trends_test.ids where name=p_name $$;

create function trends_test.key(p_n int) returns uuid language sql as $$ select ('10000000-0000-4000-8000-'||lpad(p_n::text,12,'0'))::uuid $$;

-- Submit with defaults for the Instagram post case.
create function trends_test.sub(p_loc text, p_user text, p_key uuid, p_canon text, p_ext text default null, p_submitted text default null,
  p_platform text default 'instagram', p_kind text default 'post', p_origin text default 'paste', p_author text default null,
  p_format text default 'unknown', p_topic text default null, p_lang text default null, p_market text default null, p_app text default 'estio')
returns jsonb language sql as $$
  select studio.studio_trends_submit_link(p_loc,p_app,p_user,p_key,p_origin,p_platform,p_kind,p_ext,p_canon,coalesce(p_submitted,p_canon),p_format,p_author,'t.manual.link.test',p_topic,p_lang,p_market) $$;

-- Submits as tr_member_a to Location A and remembers the contender under p_name.
create function trends_test.mk(p_name text, p_canon text, p_ext text default null, p_platform text default 'instagram', p_kind text default 'post',
  p_author text default null, p_format text default 'unknown', p_loc text default 'trends-est-a', p_user text default 'tr_member_a') returns uuid language plpgsql as $$
declare r jsonb;
begin
  r:=trends_test.sub(p_loc,p_user,gen_random_uuid(),p_canon,p_ext,null,p_platform,p_kind,'paste',p_author,p_format);
  return trends_test.keep(p_name,(r->>'contenderId')::uuid);
end $$;

create function trends_test.ver(p_loc text, p_id uuid) returns bigint language sql as $$
  select version from studio.studio_trends_reviews where location_id=p_loc and contender_id=p_id $$;
-- Moves a fixture row's timestamps into the past, so any later write to it (even one that only sets updated_at) shows in a snapshot.
create function trends_test.age(p_loc text, p_rid uuid) returns void language sql as $$
  update studio.studio_records set created_at=now()-interval '3 days', updated_at=now()-interval '2 days' where location_id=p_loc and id=p_rid $$;
create function trends_test.snap(p_loc text, p_rid uuid) returns jsonb language sql as $$
  select to_jsonb(r) from studio.studio_records r where r.location_id=p_loc and r.id=p_rid $$;

-- 1. Tenant, realm, membership and admin fences: every function denies before anything else happens.
do $$
declare v_p record; v_f text; v_n int:=0; v_calls text[];
begin
  delete from public."UserLocationRole" where "userId"='estio:tr_removed' and "locationId"='trends-est-a';
  for v_p in select * from (values
    ('other Location, admin of another','trends-est-a','estio','tr_admin_b'),
    ('other Location, member of another','trends-est-b','estio','tr_member_a'),
    ('unknown Location','trends-nowhere','estio','tr_admin_a'),
    ('Substo user on an Estio Location','trends-est-a','estio','tr_sub_admin'),
    ('Estio user presenting the Substo realm','trends-est-a','substo','tr_admin_a'),
    ('Estio user on a Substo Location','trends-sub-a','estio','tr_admin_a'),
    ('Substo user on a Substo Location as Estio','trends-sub-a','estio','tr_sub_admin'),
    ('Estio admin on a Substo Location as Substo','trends-sub-a','substo','tr_admin_a'),
    ('same Clerk id, Estio realm on a Substo Location','trends-sub-a','estio','tr_dual'),
    ('same Clerk id, Substo realm on an Estio Location','trends-est-a','substo','tr_dual'),
    ('platform admin with no membership (Estio)','trends-est-a','estio','tr_platform'),
    ('platform admin with no membership (Substo)','trends-sub-a','substo','tr_platform'),
    ('removed member','trends-est-a','estio','tr_removed')) as t(label,loc,app,usr)
  loop
    v_calls:=array[
      format('select studio.studio_trends_set_enabled(%L,%L,%L,true,0)',v_p.loc,v_p.app,v_p.usr),
      format('select trends_test.sub(%L,%L,gen_random_uuid(),%L,%L,null,'||'''instagram'',''post'',''paste'',null,''unknown'',null,null,null,%L)',v_p.loc,v_p.usr,'https://www.instagram.com/p/DENIED1/','DENIED1',v_p.app),
      format('select studio.studio_trends_decide(%L,%L,%L,gen_random_uuid(),''shortlist'',1,null)',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_mark_seen(%L,%L,%L,array[]::uuid[])',v_p.loc,v_p.app,v_p.usr),
      format('select studio.studio_trends_import_link(%L,%L,%L,gen_random_uuid(),1)',v_p.loc,v_p.app,v_p.usr)];
    foreach v_f in array v_calls loop
      perform trends_test.err(v_p.label||' :: '||left(v_f,40), v_f, '42501'); v_n:=v_n+1;
    end loop;
  end loop;
  -- A malformed principal is rejected as malformed, not as a membership answer.
  perform trends_test.err('invalid app','select studio.studio_trends_set_enabled(''trends-est-a'',''other'',''tr_admin_a'',true,0)','22023');
  perform trends_test.err('empty user','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'','' '',true,0)','22023');
  perform trends_test.err('null user','select studio.studio_trends_mark_seen(''trends-est-a'',''estio'',null,array[]::uuid[])','22023');
  -- Nothing was written by any denied call.
  perform trends_test.eq('no settings after denials',(select count(*) from studio.studio_trends_settings)::text,'0');
  perform trends_test.eq('no contenders after denials',(select count(*) from studio.studio_trends_contenders)::text,'0');
  raise notice 'denial matrix: % calls denied', v_n;
end $$;

-- 2. Admin versus member, the switch, and disabled behavior.
do $$
declare r jsonb; v_id uuid;
begin
  perform trends_test.err('member cannot enable','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_member_a'',true,0)','42501','admin_required');
  perform trends_test.err('member of Estio is not admin through a Substo admin role','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_dual'',true,0)','42501','admin_required');
  -- Writes are blocked while the switch is off (and with no settings row at all).
  perform trends_test.err('submit while off','select trends_test.sub(''trends-est-a'',''tr_member_a'',gen_random_uuid(),''https://www.instagram.com/p/OFF1/'',''OFF1'')','55000','trends_disabled');
  perform trends_test.err('decide while off','select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''shortlist'',1,null)','55000');
  perform trends_test.err('seen while off','select studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[]::uuid[])','55000');
  perform trends_test.err('import while off','select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),1)','55000');
  perform trends_test.err('invalid settings','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',null,0)','22023');
  perform trends_test.err('negative version','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',true,-1)','22023');
  perform trends_test.err('stale first version','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',true,3)','40001','version_conflict','{"enabled":false,"version":0}');

  r:=trends_test.act('enable A','studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',true,0)');
  perform trends_test.eq('enable result',r::text,'{"enabled": true, "version": 1}');
  perform trends_test.err('enable twice with 0','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',true,0)','40001','version_conflict','{"enabled":true,"version":1}');
  perform trends_test.err('enable with stale version','select studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',false,7)','40001','version_conflict','{"enabled":true,"version":1}');
  perform trends_test.eq('settings row',(select enabled::text||':'||version||':'||app||':'||updated_by_clerk_user_id from studio.studio_trends_settings where location_id='trends-est-a'),'true:1:estio:tr_admin_a');
  perform trends_test.act('enable B','studio.studio_trends_set_enabled(''trends-est-b'',''estio'',''tr_admin_b'',true,0)');
  perform trends_test.act('enable Substo','studio.studio_trends_set_enabled(''trends-sub-a'',''substo'',''tr_sub_admin'',true,0)');
  perform trends_test.eq('settings are per Location',(select count(*) from studio.studio_trends_settings)::text,'3');

  -- Turning it off keeps data; writes are blocked; turning it on again returns the same rows.
  v_id:=trends_test.mk('keep','https://www.instagram.com/p/KEEP1/','KEEP1');
  perform trends_test.act('disable A','studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',false,1)');
  perform trends_test.eq('data kept while off',(select count(*) from studio.studio_trends_contenders where location_id='trends-est-a')::text,'1');
  perform trends_test.err('submit after disable',format('select trends_test.sub(''trends-est-a'',''tr_member_a'',gen_random_uuid(),''https://www.instagram.com/p/OFF2/'',''OFF2'')'),'55000');
  perform trends_test.err('decide after disable',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''shortlist'',1,null)',v_id),'55000');
  perform trends_test.err('import after disable',format('select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v_id),'55000');
  perform trends_test.err('seen after disable',format('select studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[%L]::uuid[])',v_id),'55000');
  perform trends_test.eq('B unaffected by A switch',(select enabled::text from studio.studio_trends_settings where location_id='trends-est-b'),'true');
  r:=trends_test.act('enable A again','studio.studio_trends_set_enabled(''trends-est-a'',''estio'',''tr_admin_a'',true,2)');
  perform trends_test.eq('enable again',r::text,'{"enabled": true, "version": 3}');
  perform trends_test.eq('data survived the switch',(select count(*) from studio.studio_trends_contenders where location_id='trends-est-a' and id=v_id)::text,'1');
  perform trends_test.eq('review survived',(select state from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_id),'new');
end $$;

-- 3. Intake: dedupe by external id, canonical URL and alias; request keys; origins; malformed input.
do $$
declare r jsonb; v_c1 uuid; v_ts uuid; v_b uuid; v_before jsonb;
begin
  r:=trends_test.act('submit post',$q$trends_test.sub('trends-est-a','tr_member_a',trends_test.key(1),'https://www.instagram.com/p/CODE1/','CODE1',null,'instagram','post','paste','creator_one','unknown','Skincare','en-GB','UK')$q$);
  v_c1:=trends_test.keep('c1',(r->>'contenderId')::uuid);
  perform trends_test.eq('submit result',jsonb_build_object('created',r->'created','state',r->'state','version',r->'version')::text,'{"state": "new", "created": true, "version": 1}');
  perform trends_test.eq('contender row',(select concat_ws('|',platform,link_kind,external_id,canonical_url,format,author,evidence_id,provenance,topic,language,market,created_by_clerk_user_id,app)
    from studio.studio_trends_contenders where location_id='trends-est-a' and id=v_c1),
    'instagram|post|CODE1|https://www.instagram.com/p/CODE1/|unknown|creator_one|t.manual.link.test|manual_link|Skincare|en-GB|UK|tr_member_a|estio');
  perform trends_test.eq('review row',(select concat_ws('|',state,version,previous_state,decided_by,source_record_id) from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_c1),'new|1');
  perform trends_test.eq('one origin',(select count(*) from studio.studio_trends_origins where location_id='trends-est-a' and contender_id=v_c1)::text,'1');
  perform trends_test.eq('one alias',(select count(*) from studio.studio_trends_contender_aliases where location_id='trends-est-a' and contender_id=v_c1)::text,'1');
  perform trends_test.eq('add event',(select count(*) from studio.studio_trends_review_events where location_id='trends-est-a' and contender_id=v_c1 and action='add' and to_state='new')::text,'1');

  -- Same request key and same URL: the original result, nothing new stored.
  r:=trends_test.act('replay',$q$trends_test.sub('trends-est-a','tr_member_a',trends_test.key(1),'https://www.instagram.com/p/CODE1/','CODE1',null,'instagram','post','paste','creator_one')$q$);
  perform trends_test.eq('replay same contender',r->>'contenderId',v_c1::text);
  perform trends_test.eq('replay original created flag',r->>'created','true');
  perform trends_test.eq('replay stores no origin',(select count(*) from studio.studio_trends_origins where location_id='trends-est-a' and contender_id=v_c1)::text,'1');
  perform trends_test.err('same key, other URL',$q$select trends_test.sub('trends-est-a','tr_member_a',trends_test.key(1),'https://www.instagram.com/p/OTHER99/','OTHER99')$q$,'23505','request_key_reused');
  perform trends_test.err('same key, same URL, other member',$q$select trends_test.sub('trends-est-a','tr_member_a2',trends_test.key(1),'https://www.instagram.com/p/CODE1/','CODE1')$q$,'23505','request_key_reused');
  perform trends_test.eq('rejected key stored nothing',(select count(*) from studio.studio_trends_contenders where location_id='trends-est-a')::text,'2');

  -- Same post through a different URL form and a second member: one contender, distinct origins kept.
  r:=trends_test.act('same external id',$q$trends_test.sub('trends-est-a','tr_member_a2',trends_test.key(2),'https://www.instagram.com/reel/CODE1/','CODE1',null,'instagram','post','share','creator_one','reel')$q$);
  perform trends_test.eq('external id match',r->>'contenderId',v_c1::text);
  perform trends_test.eq('external id match not created',r->>'created','false');
  perform trends_test.eq('origins kept',(select string_agg(origin||':'||actor,',' order by id) from studio.studio_trends_origins where location_id='trends-est-a' and contender_id=v_c1),'paste:tr_member_a,share:tr_member_a2');
  perform trends_test.eq('alias added',(select count(*) from studio.studio_trends_contender_aliases where location_id='trends-est-a' and contender_id=v_c1)::text,'2');
  perform trends_test.eq('contender facts unchanged by reuse',(select canonical_url||'|'||format||'|'||created_by_clerk_user_id from studio.studio_trends_contenders where location_id='trends-est-a' and id=v_c1),'https://www.instagram.com/p/CODE1/|unknown|tr_member_a');
  perform trends_test.eq('one add event only',(select count(*) from studio.studio_trends_review_events where location_id='trends-est-a' and contender_id=v_c1)::text,'1');

  -- Canonical URL match without an external id (short link), then alias match.
  r:=trends_test.act('short link',$q$trends_test.sub('trends-est-a','tr_member_a',trends_test.key(3),'https://vm.tiktok.com/ZSHORT1/',null,null,'tiktok','short_link')$q$);
  v_ts:=trends_test.keep('ts',(r->>'contenderId')::uuid);
  perform trends_test.eq('short link created',r->>'created','true');
  r:=trends_test.act('short link again',$q$trends_test.sub('trends-est-a','tr_member_a2',trends_test.key(4),'https://vm.tiktok.com/ZSHORT1/',null,null,'tiktok','short_link','share')$q$);
  perform trends_test.eq('canonical match',r->>'contenderId',v_ts::text);
  perform trends_test.eq('canonical match not created',r->>'created','false');
  r:=trends_test.act('alias match',$q$trends_test.sub('trends-est-a','tr_member_a',trends_test.key(5),'https://www.tiktok.com/t/ZSHORT1/',null,'https://vm.tiktok.com/ZSHORT1/','tiktok','short_link')$q$);
  perform trends_test.eq('alias match contender',r->>'contenderId',v_ts::text);
  perform trends_test.eq('alias match not created',r->>'created','false');
  perform trends_test.eq('alias set',(select string_agg(alias_url,',' order by alias_url) from studio.studio_trends_contender_aliases where location_id='trends-est-a' and contender_id=v_ts),'https://vm.tiktok.com/ZSHORT1/,https://www.tiktok.com/t/ZSHORT1/');
  r:=trends_test.act('canonical equals earlier alias',$q$trends_test.sub('trends-est-a','tr_member_a',trends_test.key(6),'https://www.tiktok.com/t/ZSHORT1/',null,null,'tiktok','short_link')$q$);
  perform trends_test.eq('canonical equals alias',r->>'contenderId',v_ts::text);
  perform trends_test.eq('four origins on the short link',(select count(*) from studio.studio_trends_origins where location_id='trends-est-a' and contender_id=v_ts)::text,'4');

  -- A profile and a post of the same creator are different contenders. The same code in another Location is separate.
  r:=trends_test.act('profile',$q$trends_test.sub('trends-est-a','tr_member_a',trends_test.key(7),'https://www.instagram.com/creator_one/','creator_one',null,'instagram','profile','paste','creator_one')$q$);
  perform trends_test.eq('profile is its own contender',(r->>'created')||':'||(r->>'contenderId' <> v_c1::text),'true:true');
  r:=trends_test.act('same code in B',$q$trends_test.sub('trends-est-b','tr_member_b',trends_test.key(8),'https://www.instagram.com/p/CODE1/','CODE1')$q$);
  v_b:=trends_test.keep('b1',(r->>'contenderId')::uuid);
  perform trends_test.eq('Location B has its own contender',(r->>'created')||':'||(v_b<>v_c1)::text,'true:true');
  perform trends_test.eq('A count',(select count(*) from studio.studio_trends_contenders where location_id='trends-est-a')::text,'4');
  perform trends_test.eq('B count',(select count(*) from studio.studio_trends_contenders where location_id='trends-est-b')::text,'1');
  perform trends_test.eq('YouTube video id',trends_test.act('youtube',$q$trends_test.sub('trends-est-a','tr_member_a',trends_test.key(9),'https://www.youtube.com/shorts/ytytytytyt1','ytytytytyt1',null,'youtube','post','paste',null,'short')$q$)->>'created','true');
  -- Language, topic and market are stored only as user-entered values.
  perform trends_test.eq('no optional values stored when none are given',(select concat_ws('|',topic,language,market) from studio.studio_trends_contenders where location_id='trends-est-a' and external_id='ytytytytyt1'),'');
end $$;

-- 3b. Malformed input is rejected in SQL and stores nothing.
do $$
declare v_case record; v_before jsonb:=trends_test.counts(); v_contenders bigint:=(select count(*) from studio.studio_trends_contenders); v_origins bigint:=(select count(*) from studio.studio_trends_origins);
  v_ok text:='https://www.instagram.com/p/MALFORMED/';
begin
  for v_case in select * from (values
    ('platform','select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''x'',''post'',''M1'','''||'https://x.com/a/status/1'||''','''||'https://x.com/a/status/1'||''',''unknown'',null,''e'',null,null,null)'),
    ('link kind',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''video'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)',v_ok,v_ok)),
    ('origin',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''import'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)',v_ok,v_ok)),
    ('format',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''gif'',null,''e'',null,null,null)',v_ok,v_ok)),
    ('null key',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',null,''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)',v_ok,v_ok)),
    ('http url',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)','http://www.instagram.com/p/M1/',v_ok)),
    ('no host',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)','https://',v_ok)),
    ('space in url',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)','https://www.instagram.com/p/a b/',v_ok)),
    ('newline in url',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)',v_ok,E'https://www.instagram.com/p/a\nb/')),
    ('canonical too long',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)','https://www.instagram.com/p/'||repeat('a',2022),v_ok)),
    ('submitted too long',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,null)',v_ok,'https://www.instagram.com/p/'||repeat('a',2022))),
    ('external id too long',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',%L,%L,%L,''unknown'',null,''e'',null,null,null)',repeat('x',256),v_ok,v_ok)),
    ('author too long',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',%L,''e'',null,null,null)',v_ok,v_ok,repeat('a',201))),
    ('author control character',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',%L,''e'',null,null,null)',v_ok,v_ok,E'a\nb')),
    ('empty evidence',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,'' '',null,null,null)',v_ok,v_ok)),
    ('topic too long',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',%L,null,null)',v_ok,v_ok,repeat('t',81))),
    ('market too long',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,null,%L)',v_ok,v_ok,repeat('m',81))),
    ('language upper case',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,''EN'',null)',v_ok,v_ok)),
    ('language word',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,''english'',null)',v_ok,v_ok)),
    ('language region case',format('select studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''paste'',''instagram'',''post'',''M1'',%L,%L,''unknown'',null,''e'',null,''en-us'',null)',v_ok,v_ok))
  ) as t(label,sql)
  loop
    perform trends_test.err('malformed '||v_case.label,v_case.sql,'22023','invalid_link');
  end loop;
  perform trends_test.eq('malformed stored no contenders',(select count(*) from studio.studio_trends_contenders)::text,v_contenders::text);
  perform trends_test.eq('malformed stored no origins',(select count(*) from studio.studio_trends_origins)::text,v_origins::text);
  perform trends_test.eq('malformed created no records or jobs',trends_test.counts()::text,v_before::text);
  -- Values at the limits are accepted.
  perform trends_test.act('limit values',format('studio.studio_trends_submit_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''share'',''facebook'',''post'',%L,%L,%L,''text'',%L,''e'',%L,''fil'',%L)',
    repeat('x',255),'https://www.facebook.com/'||repeat('a',2000),'https://www.facebook.com/'||repeat('a',2000),repeat('a',200),repeat('t',80),repeat('m',80)));
  perform trends_test.eq('blank optional values become null',(select concat_ws('|',coalesce(topic,'-'),coalesce(language,'-'),coalesce(market,'-')) from studio.studio_trends_contenders c
    where c.location_id='trends-est-a' and c.external_id='ytytytytyt1'),'-|-|-');
end $$;

-- 4. Seen: per member, never changes the team decision, never crosses Locations.
do $$
declare v_c1 uuid:=trends_test.id('c1'); v_ts uuid:=trends_test.id('ts'); v_b uuid:=trends_test.id('b1'); r jsonb; v_state text;
begin
  v_state:=(select state||':'||version from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_c1);
  r:=trends_test.act('seen two',format('studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[%L,%L,%L]::uuid[])',v_c1,v_ts,v_c1));
  perform trends_test.eq('seen count (duplicates collapse)',r::text,'2');
  perform trends_test.eq('seen is for tr_member_a only',(select string_agg(clerk_user_id,',') from (select distinct clerk_user_id from studio.studio_trends_seen) s),'tr_member_a');
  perform trends_test.eq('seen did not change the decision',(select state||':'||version from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_c1),v_state);
  perform trends_test.eq('seen is idempotent',trends_test.act('seen again',format('studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[%L,%L]::uuid[])',v_c1,v_ts))::text,'2');
  perform trends_test.eq('still two rows',(select count(*) from studio.studio_trends_seen)::text,'2');
  perform trends_test.act('second member sees one',format('studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a2'',array[%L]::uuid[])',v_c1));
  perform trends_test.eq('per member rows',(select string_agg(clerk_user_id||'='||n,',' order by clerk_user_id) from (select clerk_user_id,count(*) n from studio.studio_trends_seen group by 1) s),'tr_member_a=2,tr_member_a2=1');
  perform trends_test.eq('seen app recorded',(select string_agg(distinct app,',') from studio.studio_trends_seen),'estio');
  -- A contender of another Location is ignored, not recorded.
  perform trends_test.eq('other Location ids ignored',trends_test.act('seen foreign',format('studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[%L]::uuid[])',v_b))::text,'0');
  perform trends_test.eq('no seen row for foreign id',(select count(*) from studio.studio_trends_seen where contender_id=v_b)::text,'0');
  perform trends_test.eq('unknown ids ignored',trends_test.act('seen unknown','studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[gen_random_uuid()]::uuid[])')::text,'0');
  perform trends_test.eq('empty list',trends_test.act('seen none','studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[]::uuid[])')::text,'0');
  perform trends_test.eq('exactly 100 ids allowed',trends_test.act('seen 100','studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',(select array_agg(gen_random_uuid()) from generate_series(1,100)))')::text,'0');
  perform trends_test.err('101 ids','select studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',(select array_agg(gen_random_uuid()) from generate_series(1,101)))','22023');
  perform trends_test.err('null list','select studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',null)','22023');
  perform trends_test.err('null id in list','select studio.studio_trends_mark_seen(''trends-est-a'',''estio'',''tr_member_a'',array[gen_random_uuid(),null]::uuid[])','22023');
end $$;

-- 5. Decisions: transitions, undo, versions, events.
do $$
declare v_c1 uuid:=trends_test.id('c1'); v_ts uuid:=trends_test.id('ts'); v_b uuid:=trends_test.id('b1'); r jsonb;
begin
  r:=trends_test.act('shortlist',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''shortlist'',1,null)',v_c1));
  perform trends_test.eq('shortlist result',r::text,'{"state": "shortlisted", "version": 2}');
  perform trends_test.eq('shortlist row',(select concat_ws('|',state,previous_state,decided_by,dismiss_reason) from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_c1),'shortlisted|new|tr_member_a');
  perform trends_test.err('stale version',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a2'',%L,''dismiss'',1,null)',v_c1),'40001','version_conflict','{"state":"shortlisted","version":2}');
  perform trends_test.err('shortlist twice',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a2'',%L,''shortlist'',2,null)',v_c1),'40001','illegal_transition','{"state":"shortlisted","version":2}');
  r:=trends_test.act('dismiss with reason',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a2'',%L,''dismiss'',2,''off_topic'')',v_c1));
  perform trends_test.eq('dismiss result',r::text,'{"state": "dismissed", "version": 3}');
  perform trends_test.eq('dismiss row',(select concat_ws('|',state,previous_state,decided_by,dismiss_reason) from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_c1),'dismissed|shortlisted|tr_member_a2|off_topic');
  perform trends_test.err('dismiss twice',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',3,null)',v_c1),'40001','illegal_transition','{"state":"dismissed","version":3}');
  r:=trends_test.act('undo dismiss',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a2'',%L,''restore'',3,null)',v_c1));
  perform trends_test.eq('undo returns the previous state',r::text,'{"state": "shortlisted", "version": 4}');
  perform trends_test.eq('undo clears the reason',(select coalesce(dismiss_reason,'none') from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_c1),'none');
  perform trends_test.eq('events recorded in order',(select string_agg(action||':'||coalesce(from_state,'-')||'>'||to_state||':'||coalesce(reason,'-'),',' order by id) from studio.studio_trends_review_events where location_id='trends-est-a' and contender_id=v_c1),
    'add:->new:-,shortlist:new>shortlisted:-,dismiss:shortlisted>dismissed:off_topic,restore:dismissed>shortlisted:-');

  -- From new: dismiss then undo returns to new, and undo on new is illegal.
  r:=trends_test.act('dismiss from new',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',1,''already_seen'')',v_ts));
  perform trends_test.eq('dismiss from new',r::text,'{"state": "dismissed", "version": 2}');
  r:=trends_test.act('undo to new',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''restore'',2,null)',v_ts));
  perform trends_test.eq('undo to new',r::text,'{"state": "new", "version": 3}');
  perform trends_test.err('undo on new',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''restore'',3,null)',v_ts),'40001','illegal_transition','{"state":"new","version":3}');
  -- Shortlist straight from dismissed.
  perform trends_test.act('dismiss again',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',3,''low_quality'')',v_ts));
  r:=trends_test.act('shortlist from dismissed',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''shortlist'',4,null)',v_ts));
  perform trends_test.eq('shortlist from dismissed',r::text,'{"state": "shortlisted", "version": 5}');
  perform trends_test.eq('reason cleared by shortlist',(select coalesce(dismiss_reason,'none') from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v_ts),'none');

  -- Malformed and cross-tenant requests.
  perform trends_test.err('unknown action',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''delete'',5,null)',v_ts),'22023');
  perform trends_test.err('reason on shortlist',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''restore'',5,''other'')',v_ts),'22023');
  perform trends_test.err('bad reason',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',5,''spam'')',v_ts),'22023');
  perform trends_test.err('version zero',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',0,null)',v_ts),'22023');
  perform trends_test.err('null version',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',null,null)',v_ts),'22023');
  perform trends_test.err('null contender','select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',null,''dismiss'',1,null)','22023');
  perform trends_test.err('unknown contender','select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),''dismiss'',1,null)','P0002','contender_not_found');
  perform trends_test.err('contender of another Location',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',1,null)',v_b),'P0002','contender_not_found');
  perform trends_test.eq('other Location unchanged',(select state||':'||version from studio.studio_trends_reviews where location_id='trends-est-b' and contender_id=v_b),'new:1');
  perform trends_test.err('events cannot be edited','update studio.studio_trends_review_events set reason=''x''','55000');
end $$;

-- 6. Import: one new link-only source, or an untouched reused one. No job, summary request or notice.
do $$
declare v uuid; r jsonb; v_rid uuid; v_before jsonb; v_old uuid; v_n int;
begin
  -- 6a. A new source.
  v:=trends_test.mk('i1','https://www.instagram.com/p/CODEI1/','CODEI1','instagram','post','maker','reel');
  r:=trends_test.act('import new',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),1);
  v_rid:=trends_test.keep('i1_record',(r->>'recordId')::uuid);
  perform trends_test.eq('import new result',jsonb_build_object('reused',r->'reused','state',r->'state','version',r->'version')::text,'{"state": "imported", "reused": false, "version": 2}');
  perform trends_test.eq('source row',(select concat_ws('|',kind,title,version,created_by_clerk_user_id,(deleted_at is null)::text,archived::text) from studio.studio_records where location_id='trends-est-a' and id=v_rid),'reference|maker on Instagram|1|tr_member_a|true|false');
  perform trends_test.eq('source payload exact',(select payload::text from studio.studio_records where location_id='trends-est-a' and id=v_rid),
    jsonb_build_object('url','https://www.instagram.com/p/CODEI1/','format','reel','trendsFormat','reel','platform','instagram','linkOnly',true,'channelName','maker','trendsContenderId',v,
      'summaryStatus','not_generated','importEvidence',jsonb_build_object('origin','studio_trends','enrichmentStatus','link_only'))::text);
  perform trends_test.eq('review points at the source',(select concat_ws('|',state,previous_state,source_record_id,decided_by) from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v),'imported|new|'||v_rid||'|tr_member_a');
  perform trends_test.eq('import event',(select count(*) from studio.studio_trends_review_events where location_id='trends-est-a' and contender_id=v and action='import' and from_state='new' and to_state='imported')::text,'1');
  perform trends_test.eq('no summary request in the payload',(select (payload ? 'importRequestKeys')::text||(payload ? 'summaryRequestedAt')::text from studio.studio_records where location_id='trends-est-a' and id=v_rid),'falsefalse');
  -- A second click, even with a stale version, returns the same live source and changes nothing.
  v_before:=trends_test.snap('trends-est-a',v_rid);
  r:=trends_test.act('import again, stale version',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a2'',%L,1)',v));
  perform trends_test.eq('second click',jsonb_build_object('recordId',r->'recordId','reused',r->'reused','version',r->'version')::text,jsonb_build_object('recordId',v_rid,'reused',true,'version',2)::text);
  r:=trends_test.act('import again, current version',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,2)',v));
  perform trends_test.eq('third click',r->>'recordId',v_rid::text);
  perform trends_test.eq('source untouched by clicks',trends_test.snap('trends-est-a',v_rid)::text,v_before::text);
  perform trends_test.err('imported is final for decide',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',2,null)',v),'40001','illegal_transition','{"state":"imported","version":2}');
  perform trends_test.err('imported cannot be undone',format('select studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''restore'',2,null)',v),'40001','illegal_transition');

  -- 6b. An existing source the team already edited is reused and not modified at all.
  v:=trends_test.mk('i2','https://www.instagram.com/p/CODEI2/','CODEI2','instagram','post','maker2');
  v_rid:=gen_random_uuid();
  perform studio.studio_save_record('trends-est-a',v_rid,'reference','Team title','{"url":"https://www.instagram.com/p/CODEI2/","platform":"instagram","summaryStatus":"complete","aiSummary":"Existing summary","importRequestKeys":["k1"]}',0,'tr_admin_a');
  perform studio.studio_save_record('trends-est-a',v_rid,'reference','Edited team title','{"notes":"Human notes","approved":true}',1,'tr_admin_a');
  perform trends_test.age('trends-est-a',v_rid);
  v_before:=trends_test.snap('trends-est-a',v_rid);
  perform trends_test.eq('edited source is version 2',v_before->>'version','2');
  r:=trends_test.act('import edited',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),0);
  perform trends_test.eq('edited source reused',jsonb_build_object('recordId',r->'recordId','reused',r->'reused','state',r->'state')::text,jsonb_build_object('recordId',v_rid,'reused',true,'state','imported')::text);
  perform trends_test.eq('edited source row unchanged (title, payload, version, timestamps)',trends_test.snap('trends-est-a',v_rid)::text,v_before::text);
  perform trends_test.eq('review linked to the reused source',(select source_record_id::text from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v),v_rid::text);

  -- 6c. Archived sources are reused and stay archived.
  v:=trends_test.mk('i3','https://www.instagram.com/p/CODEI3/','CODEI3');
  v_rid:=gen_random_uuid();
  perform studio.studio_save_record('trends-est-a',v_rid,'reference','Archived one','{"url":"https://www.instagram.com/p/CODEI3/","archived":true}',0,'tr_admin_a');
  perform trends_test.age('trends-est-a',v_rid);
  v_before:=trends_test.snap('trends-est-a',v_rid);
  r:=trends_test.act('import archived',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),0);
  perform trends_test.eq('archived reused',(r->>'recordId')||(r->>'reused'),v_rid::text||'true');
  perform trends_test.eq('archived stays archived and unchanged',trends_test.snap('trends-est-a',v_rid)::text,v_before::text);

  -- 6d. Binned sources are not reused; the binned row is untouched.
  v:=trends_test.mk('i4','https://www.instagram.com/p/CODEI4/','CODEI4');
  v_old:=gen_random_uuid();
  perform studio.studio_save_record('trends-est-a',v_old,'reference','Binned one','{"url":"https://www.instagram.com/p/CODEI4/"}',0,'tr_admin_a');
  update studio.studio_records set deleted_at=now()-interval '1 day' where location_id='trends-est-a' and id=v_old;
  perform trends_test.age('trends-est-a',v_old);
  v_before:=trends_test.snap('trends-est-a',v_old);
  r:=trends_test.act('import over a binned source',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),1);
  perform trends_test.eq('binned not reused',(r->>'recordId'<>v_old::text)::text||(r->>'reused'),'truefalse');
  perform trends_test.eq('binned row untouched',trends_test.snap('trends-est-a',v_old)::text,v_before::text);
  perform trends_test.eq('binned row still binned',(select (deleted_at is not null)::text from studio.studio_records where location_id='trends-est-a' and id=v_old),'true');

  -- 6e. Matching by payload.sourceUrl, an alias, and by another Location never.
  v:=trends_test.mk('i5','https://www.instagram.com/p/CODEI5/','CODEI5');
  v_rid:=gen_random_uuid();
  perform studio.studio_save_record('trends-est-a',v_rid,'reference','Has sourceUrl','{"sourceUrl":"https://www.instagram.com/p/CODEI5/"}',0,'tr_admin_a');
  perform trends_test.age('trends-est-a',v_rid);
  v_before:=trends_test.snap('trends-est-a',v_rid);
  perform trends_test.eq('sourceUrl match',trends_test.act('import sourceUrl',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v))->>'recordId',v_rid::text);
  perform trends_test.eq('sourceUrl source unchanged',trends_test.snap('trends-est-a',v_rid)::text,v_before::text);
  v:=trends_test.id('ts');
  v_rid:=gen_random_uuid();
  perform studio.studio_save_record('trends-est-a',v_rid,'reference','Saved by alias','{"url":"https://www.tiktok.com/t/ZSHORT1/"}',0,'tr_admin_a');
  perform trends_test.age('trends-est-a',v_rid);
  v_before:=trends_test.snap('trends-est-a',v_rid);
  perform trends_test.eq('alias match',trends_test.act('import alias',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,%s)',v,trends_test.ver('trends-est-a',v)))->>'recordId',v_rid::text);
  perform trends_test.eq('alias source unchanged',trends_test.snap('trends-est-a',v_rid)::text,v_before::text);
  v:=trends_test.mk('i6','https://www.instagram.com/p/CODEI6/','CODEI6');
  perform studio.studio_save_record('trends-est-b',gen_random_uuid(),'reference','Other Location','{"url":"https://www.instagram.com/p/CODEI6/"}',0,'tr_admin_b');
  r:=trends_test.act('other Location source is not reused',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),1);
  perform trends_test.eq('own Location source created',r->>'reused','false');

  -- 6f. YouTube: the same video through any URL form is one source.
  for v_n in 1..4 loop
    v_rid:=gen_random_uuid();
    perform studio.studio_save_record('trends-est-a',v_rid,'reference','Existing video '||v_n,
      jsonb_build_object('url',(array['https://www.youtube.com/watch?v=aaaaaaaaaaa','https://youtu.be/bbbbbbbbbbb?t=5','https://www.youtube.com/watch?feature=share&v=ccccccccccc&t=1','https://m.youtube.com/shorts/ddddddddddd'])[v_n]),0,'tr_admin_a');
    v:=trends_test.mk('yt'||v_n,(array['https://www.youtube.com/shorts/aaaaaaaaaaa','https://www.youtube.com/watch?v=bbbbbbbbbbb','https://www.youtube.com/shorts/ccccccccccc','https://www.youtube.com/watch?v=ddddddddddd'])[v_n],
      (array['aaaaaaaaaaa','bbbbbbbbbbb','ccccccccccc','ddddddddddd'])[v_n],'youtube','post',null,(array['short','unknown','short','unknown'])[v_n]);
    perform trends_test.age('trends-est-a',v_rid);
    v_before:=trends_test.snap('trends-est-a',v_rid);
    r:=trends_test.act('import youtube '||v_n,format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v));
    perform trends_test.eq('youtube same video reused '||v_n,(r->>'recordId')||(r->>'reused'),v_rid::text||'true');
    perform trends_test.eq('youtube source unchanged '||v_n,trends_test.snap('trends-est-a',v_rid)::text,v_before::text);
  end loop;
  -- Different video ids, including an id that merely starts the same, are not matches.
  perform studio.studio_save_record('trends-est-a',gen_random_uuid(),'reference','Other video','{"url":"https://www.youtube.com/watch?v=eeeeeeeeeeX"}',0,'tr_admin_a');
  perform studio.studio_save_record('trends-est-a',gen_random_uuid(),'reference','Longer id','{"url":"https://www.youtube.com/watch?v=fffffffffffX"}',0,'tr_admin_a');
  perform studio.studio_save_record('trends-est-a',gen_random_uuid(),'reference','Not youtube','{"url":"https://example.com/watch?v=ggggggggggg"}',0,'tr_admin_a');
  perform studio.studio_save_record('trends-est-b',gen_random_uuid(),'reference','Same video elsewhere','{"url":"https://www.youtube.com/watch?v=hhhhhhhhhhh"}',0,'tr_admin_b');
  for v_n in 1..4 loop
    v:=trends_test.mk('ytn'||v_n,(array['https://www.youtube.com/shorts/eeeeeeeeeeY','https://www.youtube.com/shorts/fffffffffff','https://www.youtube.com/shorts/ggggggggggg','https://www.youtube.com/shorts/hhhhhhhhhhh'])[v_n],
      (array['eeeeeeeeeeY','fffffffffff','ggggggggggg','hhhhhhhhhhh'])[v_n],'youtube','post',null,'short');
    r:=trends_test.act('import distinct video '||v_n,format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),1);
    perform trends_test.eq('distinct video creates a source '||v_n,r->>'reused','false');
  end loop;

  -- 6g. Version conflicts, dismissed contenders, malformed input and tenants.
  v:=trends_test.mk('i7','https://www.instagram.com/p/CODEI7/','CODEI7');
  perform trends_test.act('shortlist i7',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''shortlist'',1,null)',v));
  perform trends_test.err('import with stale version',format('select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),'40001','version_conflict','{"state":"shortlisted","version":2}');
  perform trends_test.act('dismiss i7',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''dismiss'',2,''other'')',v));
  r:=trends_test.act('import a dismissed contender',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,3)',v),1);
  perform trends_test.eq('dismissed import',(r->>'state')||':'||(select previous_state||':'||coalesce(dismiss_reason,'none') from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v),'imported:dismissed:none');
  perform trends_test.err('import null contender','select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',null,1)','22023');
  perform trends_test.err('import version zero',format('select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,0)',v),'22023');
  perform trends_test.err('import null version',format('select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,null)',v),'22023');
  perform trends_test.err('import unknown contender','select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',gen_random_uuid(),1)','P0002','contender_not_found');
  perform trends_test.err('import contender of another Location',format('select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',trends_test.id('b1')),'P0002','contender_not_found');
  perform trends_test.eq('Location B contender not imported',(select state from studio.studio_trends_reviews where location_id='trends-est-b' and contender_id=trends_test.id('b1')),'new');
end $$;

-- 7. A failure inside the Library insert (here a stand-in for the erasure guard, SQLSTATE KW010) rolls everything back.
do $$
declare v uuid; v_before jsonb; r jsonb; v_row text;
begin
  v:=trends_test.mk('guard','https://www.instagram.com/p/GUARD1/','GUARD1');
  execute 'create function trends_test.deny_insert() returns trigger language plpgsql as $f$ begin
    if new.payload->>''trendsContenderId''='||quote_literal(v::text)||' then raise exception ''Knowledge source erased'' using errcode=''KW010''; end if; return new; end $f$';
  create trigger trends_test_deny before insert on studio.studio_records for each row execute function trends_test.deny_insert();
  v_before:=trends_test.counts();
  v_row:=(select concat_ws('|',state,version,previous_state,source_record_id,decided_by) from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v);
  perform trends_test.err('guard failure',format('select studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),'KW010','Knowledge source erased');
  perform trends_test.eq('rollback: counts',trends_test.counts()::text,v_before::text);
  perform trends_test.eq('rollback: review unchanged',(select concat_ws('|',state,version,previous_state,source_record_id,decided_by) from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v),v_row);
  perform trends_test.eq('rollback: no import event',(select count(*) from studio.studio_trends_review_events where location_id='trends-est-a' and contender_id=v and action='import')::text,'0');
  perform trends_test.eq('rollback: contender still reviewable',trends_test.act('shortlist after failure',format('studio.studio_trends_decide(''trends-est-a'',''estio'',''tr_member_a'',%L,''shortlist'',1,null)',v))::text,'{"state": "shortlisted", "version": 2}');
  drop trigger trends_test_deny on studio.studio_records;
  r:=trends_test.act('import after the guard is gone',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,2)',v),1);
  perform trends_test.eq('import succeeds after the failure',(r->>'state')||':'||(r->>'reused'),'imported:false');
  drop function trends_test.deny_insert();
end $$;

-- 8. Purging a source leaves the contender imported but without a source; the next import creates a new one.
do $$
declare v uuid:=trends_test.id('i1'); v_old uuid:=trends_test.id('i1_record'); r jsonb;
begin
  delete from studio.studio_records where location_id='trends-est-a' and id=v_old;
  perform trends_test.eq('purge clears the link',(select state||':'||coalesce(source_record_id::text,'none') from studio.studio_trends_reviews where location_id='trends-est-a' and contender_id=v),'imported:none');
  r:=trends_test.act('import after purge',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,%s)',v,trends_test.ver('trends-est-a',v)),1);
  perform trends_test.eq('new source after purge',(r->>'reused')||':'||(r->>'recordId'<>v_old::text),'false:true');
  -- A binned source is not live: the next import makes another one.
  update studio.studio_records set deleted_at=now() where location_id='trends-est-a' and id=(r->>'recordId')::uuid;
  r:=trends_test.act('import after bin',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,%s)',v,trends_test.ver('trends-est-a',v)),1);
  perform trends_test.eq('new source after bin',r->>'reused','false');
end $$;

-- 9. Deleting a Location removes its Trends rows (cascade) and nothing else.
do $$
declare v_other bigint:=(select count(*) from studio.studio_trends_contenders where location_id='trends-est-a');
begin
  perform public.test_location('trends-doomed','estio','Doomed');
  perform public.test_member('trends-doomed','tr_doomed_admin','admin');
  perform studio.studio_trends_set_enabled('trends-doomed','estio','tr_doomed_admin',true,0);
  perform trends_test.sub('trends-doomed','tr_doomed_admin',gen_random_uuid(),'https://www.instagram.com/p/DOOM1/','DOOM1');
  perform studio.studio_trends_mark_seen('trends-doomed','estio','tr_doomed_admin',array[(select id from studio.studio_trends_contenders where location_id='trends-doomed')]);
  delete from public."Location" where id='trends-doomed';
  perform trends_test.eq('cascade removed every Trends row',(select (select count(*) from studio.studio_trends_settings where location_id='trends-doomed')
    +(select count(*) from studio.studio_trends_contenders where location_id='trends-doomed')+(select count(*) from studio.studio_trends_reviews where location_id='trends-doomed')
    +(select count(*) from studio.studio_trends_origins where location_id='trends-doomed')+(select count(*) from studio.studio_trends_contender_aliases where location_id='trends-doomed')
    +(select count(*) from studio.studio_trends_seen where location_id='trends-doomed')+(select count(*) from studio.studio_trends_review_events where location_id='trends-doomed'))::text,'0');
  perform trends_test.eq('other Locations untouched',(select count(*) from studio.studio_trends_contenders where location_id='trends-est-a')::text,v_other::text);
end $$;

-- 10. Over the whole run: the inbox created no job, no job event and no notice.
do $$
declare v_base jsonb:=(select counts from trends_test.baseline); v_now jsonb:=trends_test.counts();
begin
  perform trends_test.eq('no jobs in the whole run',v_now->>'jobs',v_base->>'jobs');
  perform trends_test.eq('no job events in the whole run',v_now->>'job_events',v_base->>'job_events');
  perform trends_test.eq('no notices in the whole run',v_now->>'notices',v_base->>'notices');
  perform trends_test.eq('no job has a Trends payload',(select count(*) from studio.studio_jobs where payload::text like '%trends%')::text,'0');
  -- Every function is closed to PUBLIC; the five commands are open to service_role and the helpers are not.
  perform trends_test.eq('public cannot execute any inbox function',(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='studio' and p.proname like 'studio\_trends\_%' and has_function_privilege('public',p.oid,'execute'))::text,'0');
  perform trends_test.eq('service_role commands',(select string_agg(p.proname,',' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='studio' and p.proname like 'studio\_trends\_%' and has_function_privilege('service_role',p.oid,'execute')
    -- Phase 3 connection commands are asserted by studio/tests/trends-connections-assertions.sql, monitoring commands by
    -- studio/tests/trends-monitor-assertions.sql (they are granted to service_role only where it exists, and are no inbox command).
    and p.proname not in ('studio_trends_share_connection','studio_trends_connection_shared_locations',
      'studio_trends_set_preferences','studio_trends_before_request','studio_trends_begin_run','studio_trends_claim_due_monitors','studio_trends_commit_page','studio_trends_dispatch_denied',
      'studio_trends_fail_run','studio_trends_monitor_list','studio_trends_monitor_pause','studio_trends_monitor_refresh','studio_trends_monitor_resume',
      'studio_trends_monitor_revoke','studio_trends_monitor_save','studio_trends_monitor_start','studio_trends_observation_series','studio_trends_purge_expired',
      'studio_trends_record_youtube_notification','studio_trends_youtube_subscription_lookup','studio_trends_youtube_subscription_mark',
      'studio_trends_youtube_subscription_save','studio_trends_youtube_subscriptions_due')),
    'studio_trends_decide,studio_trends_import_link,studio_trends_mark_seen,studio_trends_set_enabled,studio_trends_submit_link');
  perform trends_test.eq('tables closed to anon, authenticated and service_role',(select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='studio' and c.relname like 'studio\_trends\_%' and c.relkind='r'
    and (has_table_privilege('anon',c.oid,'select') or has_table_privilege('authenticated',c.oid,'select') or has_table_privilege('service_role',c.oid,'select')))::text,'0');
end $$;

-- Library vocabulary on import: a profile becomes a channel; long videos and YouTube posts are "video"; other posts are "post".
do $$
declare v uuid; r jsonb;
begin
  v:=trends_test.mk('fmt_profile','https://www.instagram.com/fmt.profile/','fmt.profile','instagram','profile','fmt.profile','unknown');
  r:=trends_test.act('import profile',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),1);
  perform trends_test.eq('profile imports as a channel',(select kind||'|'||(payload->>'format')||'|'||(payload->>'trendsFormat') from studio.studio_records where location_id='trends-est-a' and id=(r->>'recordId')::uuid),'channel|channel|unknown');
  v:=trends_test.mk('fmt_yt','https://www.youtube.com/watch?v=FmtVideo001','FmtVideo001','youtube','post',null,'unknown');
  r:=trends_test.act('import youtube',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),1);
  perform trends_test.eq('youtube post is a video',(select kind||'|'||(payload->>'format') from studio.studio_records where location_id='trends-est-a' and id=(r->>'recordId')::uuid),'reference|video');
  v:=trends_test.mk('fmt_fb','https://www.facebook.com/fmtpage/posts/FmtPost01','FmtPost01','facebook','post','fmtpage','unknown');
  r:=trends_test.act('import facebook post',format('studio.studio_trends_import_link(''trends-est-a'',''estio'',''tr_member_a'',%L,1)',v),1);
  perform trends_test.eq('facebook post is a post',(select kind||'|'||(payload->>'format') from studio.studio_records where location_id='trends-est-a' and id=(r->>'recordId')::uuid),'reference|post');
end $$;

select 'Studio Trends review inbox SQL assertions passed' as result;
