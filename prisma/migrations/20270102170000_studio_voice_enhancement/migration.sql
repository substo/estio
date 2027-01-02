-- Bind the processing purpose before signing a PUT. Recovery must also skip transcription.
alter table studio.studio_uploads add column voice_take boolean not null default false;
create function studio.studio_create_voice_upload(p_location_id text,p_actor_app text,p_clerk_user_id text,
 p_upload_id uuid,p_record_id uuid,p_original_filename text,p_content_type text,p_byte_size bigint,p_bucket_id text)
returns studio.studio_uploads language plpgsql security definer set search_path='' as $$
declare u studio.studio_uploads%rowtype;
begin
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 if p_original_filename is distinct from 'Narration take.wav' or p_content_type is distinct from 'audio/wav'
  or p_byte_size not between 48044 and 5760044 or p_byte_size%2<>0
  or not exists(select 1 from studio.studio_records where id=p_record_id and location_id=p_location_id
    and kind='content' and not archived and deleted_at is null)
 then raise exception 'Invalid voice take' using errcode='22023'; end if;
 u:=studio.studio_create_upload(p_location_id,p_actor_app,p_clerk_user_id,p_upload_id,p_record_id,
   p_original_filename,p_content_type,p_byte_size,p_bucket_id);
 if not u.voice_take then
  update studio.studio_uploads set voice_take=true where id=u.id and status='awaiting_upload'
    and transcription_job_id is null returning * into u;
  if not found then raise exception 'Upload id already used' using errcode='23505'; end if;
 end if;
 return u;
end $$;
revoke all on function studio.studio_create_voice_upload(text,text,text,uuid,uuid,text,text,bigint,text) from public;
grant execute on function studio.studio_create_voice_upload(text,text,text,uuid,uuid,text,text,bigint,text) to service_role;

CREATE OR REPLACE FUNCTION studio.studio_complete_upload(p_location_id text, p_actor_app text, p_clerk_user_id text, p_upload_id uuid, p_observed_size bigint) RETURNS studio.studio_uploads
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_row studio.studio_uploads%rowtype;
  v_media uuid;
  v_job studio.studio_jobs%rowtype;
begin
  perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
  select * into v_row from studio.studio_uploads where id=p_upload_id and location_id=p_location_id for update;
  if not found then raise exception 'Upload not found' using errcode = '22023'; end if;
  if v_row.created_by_clerk_user_id <> p_clerk_user_id then raise exception 'Only the uploader can finish this upload' using errcode = '42501'; end if;
  if v_row.status = 'uploaded' then return v_row; end if;
  if pg_catalog.now() >= v_row.expires_at + interval '6 hours' then raise exception 'Upload expired' using errcode = '22023'; end if;
  if p_observed_size is distinct from v_row.byte_size then raise exception 'Stored object size does not match' using errcode = '22023'; end if;
  insert into studio.studio_media_objects(location_id,storage_provider,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
    values(p_location_id,'cloudflare_r2',v_row.bucket_id,v_row.object_key,v_row.original_filename,v_row.content_type,v_row.byte_size,null,p_clerk_user_id)
    returning id into v_media;
  if not v_row.voice_take then
    v_job := studio.studio_enqueue_job(p_location_id,'studio.transcribe_upload',pg_catalog.jsonb_build_object('uploadId',p_upload_id),
    'transcribe:' || p_upload_id::text, p_clerk_user_id, 5);
  end if;
  update studio.studio_uploads set status='uploaded', media_object_id=v_media, uploaded_at=pg_catalog.now(), transcription_job_id=v_job.id
    where id=p_upload_id returning * into v_row;
  return v_row;
end;
$$;

-- An active take is the latest explicit selection for the owner and spoken beat.
-- Existing narration and camera uploads acquire no implicit selection.
create table studio.studio_voice_takes (
  upload_id uuid primary key references studio.studio_uploads(id) on delete cascade,
  original uuid not null references studio.studio_uploads(id) on delete cascade,
  beat integer not null check (beat between 1 and 200),
  beat_key text not null check (beat_key ~ '^[0-9a-f]{64}$'),
  finish text not null check (finish in ('restore','level','original','isolated')),
  saved_at timestamptz not null default clock_timestamp(),
  check ((finish='isolated')=(upload_id<>original))
);
alter table studio.studio_voice_takes enable row level security;
grant select on studio.studio_voice_takes to service_role;
create index studio_voice_takes_beat on studio.studio_voice_takes(beat_key, saved_at desc);

create function studio.studio_select_voice_take(p_location_id text,p_actor_app text,p_clerk_user_id text,
 p_record_id uuid,p_version bigint,p_beat integer,p_key text,p_upload uuid,p_original uuid,p_finish text,p_previous uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_id uuid; n int;
begin
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 perform 1 from studio.studio_records where location_id=p_location_id and id=p_record_id
  and version=p_version and kind='content' and not archived and deleted_at is null for update;
 if not found then raise exception 'Changed script' using errcode='40001'; end if;
 select count(*) into n from studio.studio_uploads u where u.id in (p_upload,p_original)
  and u.location_id=p_location_id and u.record_id=p_record_id and u.status='uploaded'
  and u.deleted_at is null and u.media_object_id is not null and u.created_by_clerk_user_id=p_clerk_user_id
  and u.voice_take and u.transcription_job_id is null
  and u.content_type='audio/wav' and u.original_filename='Narration take.wav' and u.byte_size between 48044 and 5760044;
 if n<>(case when p_upload=p_original then 1 else 2 end) then raise exception 'Unknown take' using errcode='42501'; end if;
 select t.upload_id into current_id from studio.studio_voice_takes t join studio.studio_uploads u on u.id=t.upload_id
  join studio.studio_uploads o on o.id=t.original where u.location_id=p_location_id and u.record_id=p_record_id
  and u.created_by_clerk_user_id=p_clerk_user_id and t.beat_key=p_key and t.beat=p_beat
  and u.deleted_at is null and o.deleted_at is null and u.status='uploaded' and o.status='uploaded'
  order by t.saved_at desc,t.upload_id desc limit 1;
 if current_id=p_upload then return current_id; end if;
 if current_id is distinct from p_previous then raise exception 'Changed selection' using errcode='40001'; end if;
 insert into studio.studio_voice_takes(upload_id,original,beat,beat_key,finish)
  values(p_upload,p_original,p_beat,p_key,p_finish);
 return p_upload;
end $$;
revoke all on function studio.studio_select_voice_take(text,text,text,uuid,bigint,integer,text,uuid,uuid,text,uuid) from public;
grant execute on function studio.studio_select_voice_take(text,text,text,uuid,bigint,integer,text,uuid,uuid,text,uuid) to service_role;

CREATE OR REPLACE FUNCTION studio.studio_request_video_assembly(p_location_id text,p_actor_app text,p_clerk_user_id text,p_record_id uuid,p_options jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare rec studio.studio_records%rowtype; d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; script text; media jsonb; vo boolean; mu boolean; po boolean; why text; v studio.studio_voices%rowtype; vj jsonb; vids uuid[]; vopt jsonb; vcount integer; business jsonb; scope text; topics jsonb;
 takes jsonb:=p_options->'recordings'; needs_reuse boolean:=false; modes jsonb;
begin
 if p_options is null or jsonb_typeof(p_options)<>'object' or exists(select 1 from jsonb_object_keys(p_options) k where k not in ('voiceover','music','portrait','voice','researchScope','recordings'))
  or exists(select 1 from jsonb_each(p_options) e where e.key not in ('voice','researchScope','recordings') and jsonb_typeof(e.value)<>'boolean')
  or (p_options ? 'voice' and (jsonb_typeof(p_options->'voice')<>'object' or exists(select 1 from jsonb_object_keys(p_options->'voice') k where k not in ('voiceId','uploadIds'))
      or coalesce(p_options#>>'{voice,voiceId}','') !~ '^[0-9a-f-]{36}$'
      or (p_options->'voice' ? 'uploadIds' and (jsonb_typeof(p_options#>'{voice,uploadIds}')<>'array' or jsonb_array_length(p_options#>'{voice,uploadIds}')>200
          or exists(select 1 from jsonb_array_elements(p_options#>'{voice,uploadIds}') e where jsonb_typeof(e)<>'string' or e#>>'{}' !~ '^[0-9a-f-]{36}$'))))) then raise exception 'Invalid video options' using errcode='22023'; end if;
 scope:=coalesce(p_options->>'researchScope','internal');
 if scope not in ('internal','internal_and_web') then raise exception 'Invalid research scope' using errcode='22023'; end if;
 vo:=coalesce((p_options->>'voiceover')::boolean,false); mu:=coalesce((p_options->>'music')::boolean,false); po:=coalesce((p_options->>'portrait')::boolean,false);
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 perform studio.studio_lock_ai_manager(p_location_id,p_actor_app,p_clerk_user_id);
 select * into rec from studio.studio_records where location_id=p_location_id and id=p_record_id and kind='content' for update;
 if not found then raise exception 'Content not found' using errcode='VA001'; end if;
 script:=btrim(coalesce(rec.payload->>'script',''));
 if char_length(script)<1 then raise exception 'No saved script' using errcode='VA002'; end if;
 if char_length(script)>20000 then raise exception 'Script too long' using errcode='VA003'; end if;
 select * into j from studio.studio_jobs where location_id=p_location_id and kind='studio.video_assemble' and payload->>'recordId'=p_record_id::text and status in ('queued','running') limit 1;
  if found then
   if takes is not null or j.payload#>>'{voice,engine}'='recorded' then
    raise exception 'Already making a video' using errcode='VA017';
   end if;
   if scope='internal_and_web' AND j.payload->>'researchScope' IS DISTINCT FROM scope THEN
    raise exception 'An internal video request is already in progress' using errcode='VA015';
   end if;
   return jsonb_build_object('jobId',j.id,'status',j.status,'reused',true);
  end if;
 vj:=null;
 if takes is not null then
  if not vo or p_options ? 'voice' or rec.archived or rec.deleted_at is not null
     or jsonb_typeof(takes) is distinct from 'object' or (takes->>'version') is distinct from rec.version::text
     or jsonb_typeof(takes->'ids') is distinct from 'array' or jsonb_typeof(takes->'keys') is distinct from 'array'
     or jsonb_array_length(takes->'ids') not between 1 and 200
     or jsonb_array_length(takes->'ids')<>jsonb_array_length(takes->'keys')
  then raise exception 'Stale takes' using errcode='VA016'; end if;
  select count(*), jsonb_agg(t.finish order by x.idx), bool_or(t.finish='restore')
   into vcount,modes,needs_reuse
   from jsonb_array_elements_text(takes->'ids') with ordinality x(id,idx)
   join studio.studio_voice_takes t on t.upload_id=x.id::uuid and t.beat=x.idx
     and t.beat_key=(takes->'keys'->>(x.idx::int-1))
   join studio.studio_uploads u on u.id=t.upload_id
   join studio.studio_uploads o on o.id=t.original
   where u.location_id=p_location_id and u.record_id=p_record_id and u.created_by_clerk_user_id=p_clerk_user_id
     and u.status='uploaded' and u.deleted_at is null and o.status='uploaded' and o.deleted_at is null
     and not exists(select 1 from studio.studio_voice_takes newer
       join studio.studio_uploads a on a.id=newer.upload_id join studio.studio_uploads b on b.id=newer.original
       where a.location_id=p_location_id and a.record_id=p_record_id and a.created_by_clerk_user_id=p_clerk_user_id
       and newer.beat_key=t.beat_key and a.deleted_at is null and b.deleted_at is null
       and a.status='uploaded' and b.status='uploaded' and (newer.saved_at,newer.upload_id)>(t.saved_at,t.upload_id));
  if vcount<>jsonb_array_length(takes->'ids') then raise exception 'Missing takes' using errcode='VA016'; end if;
  vj:=jsonb_build_object('engine','recorded','uploadIds',takes->'ids','finishes',modes);
 elsif vo then
  if not p_options ? 'voice' then raise exception 'Choose a voice' using errcode='VA006'; end if;
  select * into v from studio.studio_voices x where x.location_id=p_location_id and x.id=(p_options#>>'{voice,voiceId}')::uuid;
  if not found then raise exception 'Voice not found' using errcode='VA006'; end if;
  if v.provider='local' then
   vj:=jsonb_build_object('engine','local','model','mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit','speaker',v.provider_voice_id);
  else
   select coalesce(array_agg(x::uuid),'{}') into vids from jsonb_array_elements_text(coalesce(p_options#>'{voice,uploadIds}','[]'::jsonb)) x;
   select count(*) into vcount from studio.studio_uploads u where u.location_id=p_location_id and u.record_id=p_record_id and u.status='uploaded' and not u.voice_take and u.deleted_at is null and u.id=any(vids) and u.original_filename ~ '^Narration ';
   if coalesce(array_length(vids,1),0)=0 or vcount<>array_length(vids,1) then raise exception 'Narration is not ready' using errcode='VA007'; end if;
   vj:=jsonb_build_object('engine','hosted','provider',v.provider,'name',left(v.name,80),'uploadIds',to_jsonb(vids));
  end if;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('uploadId',u.id,'name',u.original_filename,'contentType',u.content_type,'byteSize',u.byte_size) order by u.created_at),'[]'::jsonb) into media
  from (select * from studio.studio_uploads x where x.location_id=p_location_id and x.record_id=p_record_id and x.status='uploaded' and x.deleted_at is null and x.media_object_id is not null
         and (x.content_type like 'video/%' or x.content_type like 'audio/%') and x.original_filename !~ '^Edited video ' and x.original_filename !~ '^Narration ' order by x.created_at limit 40) u;
 if jsonb_array_length(media)=0 and not vo then raise exception 'No footage' using errcode='VA004'; end if;
 if (select coalesce(sum((m->>'byteSize')::bigint),0) from jsonb_array_elements(media) m)>21474836480 then raise exception 'Footage too large' using errcode='VA005'; end if;
 select * into d from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null
  and x.processing_enabled and 'studio.video_assemble'=any(x.allowed_kinds) and x.report->'handlers' ? 'studio.video_assemble'
  and x.report#>>'{videoAssembly,ready}'='true'
  and (takes is null or (x.report#>>'{videoAssembly,recordings}'='1'
    and (not needs_reuse or x.report#>>'{videoAssembly,reuse}'='1')
    and not x.paused and coalesce(x.report->>'draining','false')='false'
    and x.seen_at between clock_timestamp()-interval '90 seconds' and clock_timestamp()))
  and (scope='internal' or (x.report->>'knowledgeWebResearchVersion'='1' and not x.paused
    and x.seen_at BETWEEN clock_timestamp()-interval '90 seconds' AND clock_timestamp()
    and coalesce(x.report->>'draining','false')='false'
    and x.report#>>'{claude,ready}'='true' and x.report#>>'{claude,loginMethod}'='claudeai')) order by x.seen_at desc nulls last limit 1 for share;
 if not found then
  if takes is not null then raise exception 'Mac not ready for takes' using errcode='VA018'; end if;
  if scope='internal_and_web' then raise exception 'Internet research needs companion 24' using errcode='KW006'; end if;
  why:=case
   when not exists(select 1 from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null) then 'VA011'
   when not exists(select 1 from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null and x.processing_enabled) then 'VA012'
   when not exists(select 1 from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null and x.processing_enabled and x.report->'handlers' ? 'studio.video_assemble') then 'VA014'
   else 'VA013' end;
  raise exception 'No ready Mac' using errcode=why;
 end if;
 business:=studio.studio_our_business_context(p_location_id);
 IF scope='internal_and_web' THEN
   topics:=studio.studio_search_knowledge(p_location_id,left(rec.title,120),NULL,NULL);
 END IF;
 j:=studio.studio_enqueue_job(p_location_id,'studio.video_assemble',
   jsonb_build_object('recordId',p_record_id,'recordVersion',rec.version,'title',left(rec.title,200),'script',script,'options',jsonb_build_object('voiceover',vo,'music',mu,'portrait',po),'media',media)||case when vj is null then '{}'::jsonb else jsonb_build_object('voice',vj) end
   || CASE WHEN business IS NULL AND scope='internal' THEN '{}'::jsonb ELSE
      jsonb_strip_nulls(jsonb_build_object('briefVersion',2,'ourBusiness',business,'researchScope',scope,
        'profile',studio.studio_consumer_business_profile(p_location_id),'researchTopics',topics->'layers',
        'researchSubjectId',CASE WHEN scope='internal_and_web' THEN studio.studio_consumer_research_subject(p_location_id,left(rec.title,120),topics) END))
      END,
   'vassemble:'||p_record_id::text||':'||gen_random_uuid()::text,p_clerk_user_id,1);
 if j.execution_target<>'device' or (takes is not null and j.device_id is distinct from d.id) then update studio.studio_jobs set execution_target='device',device_id=d.id where id=j.id returning * into j; end if;
 return jsonb_build_object('jobId',j.id,'status',j.status,'reused',false);
end $$;
