-- Library items (saved videos, posts and channels) join the Studio Bin.
-- Delete = move to the Bin for 30 days (restorable), after a preview of what goes with it. The nightly purge removes files first, rows second.
-- A binned item is also marked archived so every existing reader that skips archived Library items skips it; restore reverses exactly what delete did.
-- Additive: one nullable column, new functions, and replaced Bin functions that behave as before for the existing 'content' and 'upload' kinds.

ALTER TABLE studio.studio_records ADD COLUMN bin_group uuid;
-- Records deleted together with a Library item (its scripts) carry the item's id. They travel with it: listed, restored and purged as one.
CREATE INDEX studio_records_bin_group_idx ON studio.studio_records (location_id, bin_group) WHERE bin_group IS NOT NULL;

-- What belongs to a Library item. Internal: callers check Location membership first. Names and counts only; no stored text beyond short titles.
CREATE FUNCTION studio.studio_library_cascade(p_location_id text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
declare
 r studio.studio_records%rowtype; v_slides integer; v_segments integer; v_uploads jsonb; v_uploads_n integer; v_highlights integer;
 v_scripts jsonb; v_linked integer; v_reasons text[] := '{}'; v_k jsonb;
begin
 select * into r from studio.studio_records where location_id = p_location_id and id = p_id and kind in ('reference', 'channel');
 if not found then return null; end if;
 select coalesce(max(c), 0) into v_slides from (
   select count(*) c from studio.studio_video_frames f join studio.studio_video_transcriptions t on t.location_id = f.location_id and t.id = f.transcription_id
   where t.location_id = p_location_id and t.record_id = p_id group by f.transcription_id) s;
 select coalesce(max(c), 0) into v_segments from (
   select coalesce(sum(jsonb_array_length(ch.segments)), 0) c from studio.studio_video_transcript_chunks ch join studio.studio_video_transcriptions t on t.location_id = ch.location_id and t.id = ch.transcription_id
   where t.location_id = p_location_id and t.record_id = p_id group by ch.transcription_id) s;
 select count(*), coalesce(jsonb_agg(u.original_filename order by u.original_filename) filter (where u.n <= 8), '[]') into v_uploads_n, v_uploads
   from (select original_filename, row_number() over (order by original_filename) n from studio.studio_uploads where location_id = p_location_id and record_id = p_id and status = 'uploaded') u;
 select count(*) into v_highlights from studio.studio_source_highlights where location_id = p_location_id and record_id = p_id;
 select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'hasScript', nullif(btrim(c.payload->>'script'), '') is not null) order by c.title), '[]') into v_scripts
   from (select distinct c.id, c.title, c.payload from studio.studio_record_links l join studio.studio_records c on c.location_id = l.location_id and c.id = l.source_id
     where l.location_id = p_location_id and l.target_id = p_id and c.kind = 'content' and c.deleted_at is null limit 50) c;
 select count(*) into v_linked from studio.studio_record_links l join studio.studio_records s on s.location_id = l.location_id and s.id = l.source_id
   where l.location_id = p_location_id and l.target_id = p_id and s.kind in ('reference', 'channel') and s.deleted_at is null;
 if exists (select 1 from studio.studio_video_transcriptions where location_id = p_location_id and record_id = p_id and status in ('queued', 'running')) then v_reasons := array_append(v_reasons, 'transcription'::text); end if;
 if exists (select 1 from studio.studio_library_summary_requests q join studio.studio_jobs j on j.id = q.job_id where q.location_id = p_location_id and q.record_id = p_id and j.status in ('queued', 'running')) then v_reasons := array_append(v_reasons, 'summary'::text); end if;
 if exists (select 1 from studio.studio_knowledge_agent_intakes i join studio.studio_jobs j on j.id = i.job_id where i.location_id = p_location_id and i.source_id = p_id and j.status in ('queued', 'running')) then v_reasons := array_append(v_reasons, 'knowledge'::text); end if;
 with ex as (
   select x.id from studio.studio_knowledge_excerpts x join studio.studio_knowledge_subject_sources s on s.location_id = x.location_id and s.id = x.source_id
   where x.location_id = p_location_id and s.library_record_id = p_id),
  ins as (
   select i.id, i.status, i.statement,
     not exists (select 1 from studio.studio_knowledge_evidence e2 where e2.location_id = p_location_id and e2.insight_id = i.id and e2.excerpt_id not in (select id from ex)) as only_this
   from studio.studio_knowledge_insights i
   where i.location_id = p_location_id and i.status in ('pending', 'approved') and i.id in (select e.insight_id from studio.studio_knowledge_evidence e where e.location_id = p_location_id and e.excerpt_id in (select id from ex))),
  samples as (select id, status, only_this, left(statement, 160) statement from ins order by (status = 'approved') desc, id limit 6)
 select jsonb_build_object('excerpts', (select count(*) from ex), 'points', (select count(*) from ins),
   'approved', (select count(*) from ins where status = 'approved'), 'pending', (select count(*) from ins where status = 'pending'),
   'onlyThisApproved', (select count(*) from ins where status = 'approved' and only_this), 'onlyThisPending', (select count(*) from ins where status = 'pending' and only_this),
   'samples', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'status', status, 'onlyThisSource', only_this, 'statement', statement)) from samples), '[]'))
   into v_k;
 return jsonb_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'archived', r.archived, 'version', r.version,
  'processing', jsonb_build_object('active', cardinality(v_reasons) > 0, 'reasons', to_jsonb(v_reasons)),
  'slides', v_slides, 'transcript', jsonb_build_object('segments', v_segments, 'chars', char_length(coalesce(r.payload->>'transcript', ''))),
  'summary', (coalesce(nullif(btrim(r.payload->>'aiSummary'), ''), nullif(btrim(r.payload->>'summary'), '')) is not null),
  'uploads', jsonb_build_object('count', v_uploads_n, 'names', v_uploads), 'highlights', v_highlights,
  'knowledge', v_k, 'scripts', v_scripts, 'linkedRecords', v_linked);
end $$;

CREATE FUNCTION studio.studio_library_delete_preview(p_location_id text, p_actor_app text, p_clerk_user_id text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
declare out jsonb;
begin
 perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
 out := studio.studio_library_cascade(p_location_id, p_id);
 if out is null or exists (select 1 from studio.studio_records where location_id = p_location_id and id = p_id and deleted_at is not null) then return null; end if;
 return out;
end $$;

-- Move a Library item to the Bin. p_keep_scripts lists linked scripts to leave in place; p_keep_knowledge = false rejects the points that rest only on this item.
-- Approved Knowledge keeps working either way: citations point at saved excerpts, which are copies and survive the item ("Source removed").
CREATE FUNCTION studio.studio_library_delete(p_location_id text, p_actor_app text, p_clerk_user_id text, p_id uuid, p_keep_scripts uuid[] DEFAULT '{}', p_keep_knowledge boolean DEFAULT true) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare r studio.studio_records%rowtype; c jsonb; v_now timestamptz := clock_timestamp();
begin
 perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
 select * into r from studio.studio_records where location_id = p_location_id and id = p_id and kind in ('reference', 'channel') and deleted_at is null for update;
 if not found then return false; end if;
 c := studio.studio_library_cascade(p_location_id, p_id);
 if (c->'processing'->>'active')::boolean then raise exception 'Library item is still processing' using errcode = 'LB001'; end if;
 update studio.studio_records s set deleted_at = v_now, bin_group = p_id
  where s.location_id = p_location_id and s.kind = 'content' and s.deleted_at is null
    and s.id in (select (x->>'id')::uuid from jsonb_array_elements(c->'scripts') x)
    and s.id <> all (coalesce(p_keep_scripts, '{}'));
 if not coalesce(p_keep_knowledge, true) then
  update studio.studio_knowledge_insights i
   set status = 'rejected', version = i.version + 1,
       payload = i.payload || jsonb_build_object('removedWithSource', jsonb_build_object('id', p_id, 'was', i.status))
   where i.location_id = p_location_id and i.status in ('pending', 'approved')
     and exists (
          select 1 from studio.studio_knowledge_evidence e join studio.studio_knowledge_excerpts x on x.location_id = e.location_id and x.id = e.excerpt_id
          join studio.studio_knowledge_subject_sources ss on ss.location_id = x.location_id and ss.id = x.source_id
          where e.location_id = p_location_id and e.insight_id = i.id and ss.library_record_id = p_id)
     and not exists (
          select 1 from studio.studio_knowledge_evidence e2 join studio.studio_knowledge_excerpts x2 on x2.location_id = e2.location_id and x2.id = e2.excerpt_id
          left join studio.studio_knowledge_subject_sources ss2 on ss2.location_id = x2.location_id and ss2.id = x2.source_id
          where e2.location_id = p_location_id and e2.insight_id = i.id and ss2.library_record_id is distinct from p_id);
 end if;
 update studio.studio_records
  set deleted_at = v_now, bin_group = p_id,
      payload = payload || '{"archived":true}'::jsonb || case when r.archived then '{"binWasArchived":true}'::jsonb else '{}'::jsonb end
  where location_id = p_location_id and id = p_id;
 return true;
end $$;

-- Restore also brings back what travelled with a Library item.
CREATE OR REPLACE FUNCTION studio.studio_restore_bin_item(p_location_id text, p_actor_app text, p_clerk_user_id text, p_kind text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare n integer;
begin
 perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
 if p_kind = 'content' then
  update studio.studio_records set deleted_at = null where location_id = p_location_id and id = p_id and kind = 'content' and deleted_at is not null and bin_group is null;
 elsif p_kind = 'library' then
  update studio.studio_records
   set deleted_at = null, bin_group = null,
       payload = case when payload ? 'binWasArchived' then payload - 'binWasArchived' else payload - 'archived' end
   where location_id = p_location_id and id = p_id and kind in ('reference', 'channel') and deleted_at is not null;
  get diagnostics n = row_count;
  if n > 0 then
   update studio.studio_records set deleted_at = null, bin_group = null where location_id = p_location_id and bin_group = p_id and kind = 'content';
   update studio.studio_knowledge_insights i
    set status = i.payload->'removedWithSource'->>'was', version = i.version + 1, payload = i.payload - 'removedWithSource'
    where i.location_id = p_location_id and i.status = 'rejected' and i.payload->'removedWithSource'->>'id' = p_id::text
      and i.payload->'removedWithSource'->>'was' in ('pending', 'approved');
  end if;
  return n > 0;
 elsif p_kind = 'upload' then
  if exists (select 1 from studio.studio_uploads u join studio.studio_records r on r.location_id = u.location_id and r.id = u.record_id where u.location_id = p_location_id and u.id = p_id and r.deleted_at is not null) then
   raise exception 'Restore the piece first' using errcode = 'BN002'; end if;
  update studio.studio_uploads set deleted_at = null where location_id = p_location_id and id = p_id and deleted_at is not null;
 else raise exception 'Invalid bin item' using errcode = '22023'; end if;
 get diagnostics n = row_count;
 return n > 0;
end $$;

-- What is in the Bin, newest first. Uploads and scripts that belong to a binned item travel with it and are not listed.
CREATE OR REPLACE FUNCTION studio.studio_list_bin(p_location_id text, p_actor_app text, p_clerk_user_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
 return coalesce((select jsonb_agg(x order by x->>'deletedAt' desc) from (
  select jsonb_build_object('kind', 'content', 'id', r.id, 'name', r.title, 'deletedAt', r.deleted_at, 'detail',
    (select count(*) from studio.studio_uploads u where u.location_id = r.location_id and u.record_id = r.id and u.status = 'uploaded')) x
   from studio.studio_records r where r.location_id = p_location_id and r.kind = 'content' and r.deleted_at is not null and r.bin_group is null
  union all
  select jsonb_build_object('kind', 'library', 'id', r.id, 'name', r.title, 'deletedAt', r.deleted_at, 'detail',
    concat_ws(' · ', case r.kind when 'channel' then 'Watched channel' else 'Library source' end,
      (select case count(*) when 0 then null when 1 then '1 script' else count(*) || ' scripts' end from studio.studio_records s where s.location_id = r.location_id and s.bin_group = r.id and s.kind = 'content')))
   from studio.studio_records r where r.location_id = p_location_id and r.kind in ('reference', 'channel') and r.deleted_at is not null
  union all
  select jsonb_build_object('kind', 'upload', 'id', u.id, 'name', u.original_filename, 'deletedAt', u.deleted_at, 'detail', p.title)
   from studio.studio_uploads u join studio.studio_records p on p.location_id = u.location_id and p.id = u.record_id
   where u.location_id = p_location_id and u.deleted_at is not null and p.deleted_at is null
 ) s), '[]'::jsonb);
end $$;

-- Purge plan (server only): the items binned before the cutoff and every stored file each owns (including its binned scripts), so the server can remove the files first.
CREATE OR REPLACE FUNCTION studio.studio_bin_purge_plan(p_cutoff timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare out jsonb := '[]'::jsonb; it record; objs jsonb; jobs jsonb; ids uuid[];
begin
 if p_limit is null or p_limit not between 1 and 200 then raise exception 'Invalid limit' using errcode = '22023'; end if;
 for it in
  select 'content'::text kind, r.location_id, r.id, r.deleted_at from studio.studio_records r where r.kind = 'content' and r.bin_group is null and r.deleted_at is not null and r.deleted_at <= p_cutoff
  union all
  select 'library', r.location_id, r.id, r.deleted_at from studio.studio_records r where r.kind in ('reference', 'channel') and r.deleted_at is not null and r.deleted_at <= p_cutoff
  union all
  select 'upload', u.location_id, u.id, u.deleted_at from studio.studio_uploads u where u.deleted_at is not null and u.deleted_at <= p_cutoff
   and not exists (select 1 from studio.studio_records r where r.location_id = u.location_id and r.id = u.record_id and r.deleted_at is not null and r.deleted_at <= p_cutoff)
  order by 4 limit p_limit
 loop
  if it.kind in ('content', 'library') then
   ids := array[it.id] || coalesce((select array_agg(s.id) from studio.studio_records s where s.location_id = it.location_id and s.bin_group = it.id and s.kind = 'content' and s.deleted_at is not null), '{}');
   select coalesce(jsonb_agg(distinct jsonb_build_object('bucket', b, 'key', k)), '[]') into objs from (
     select u.bucket_id b, u.object_key k from studio.studio_uploads u where u.location_id = it.location_id and u.record_id = any (ids)
     union select m.bucket_id, m.object_key from studio.studio_uploads u join studio.studio_media_objects m on m.id = u.media_object_id and m.location_id = u.location_id where u.location_id = it.location_id and u.record_id = any (ids)
     union select m.bucket_id, m.object_key from studio.studio_legacy_files f join studio.studio_media_objects m on m.id = f.media_object_id and m.location_id = f.location_id where f.location_id = it.location_id and f.record_id = any (ids)
     union select fr.bucket_id, fr.object_key from studio.studio_video_transcriptions t join studio.studio_video_frames fr on fr.location_id = t.location_id and fr.transcription_id = t.id where t.location_id = it.location_id and t.record_id = any (ids) and fr.bucket_id is not null
   ) o;
   select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'userId', j.created_by_clerk_user_id, 'files', coalesce(j.result->'files', '[]'::jsonb))), '[]') into jobs from studio.studio_jobs j
    where j.location_id = it.location_id and j.kind = 'studio.character_sheet' and (j.payload->>'recordId' = any (select unnest(ids)::text)
      or j.payload->>'uploadId' in (select u.id::text from studio.studio_uploads u where u.location_id = it.location_id and u.record_id = any (ids)));
  else
   select coalesce(jsonb_agg(distinct jsonb_build_object('bucket', b, 'key', k)), '[]') into objs from (
     select u.bucket_id b, u.object_key k from studio.studio_uploads u where u.location_id = it.location_id and u.id = it.id
     union select m.bucket_id, m.object_key from studio.studio_uploads u join studio.studio_media_objects m on m.id = u.media_object_id and m.location_id = u.location_id where u.location_id = it.location_id and u.id = it.id
   ) o;
   select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'userId', j.created_by_clerk_user_id, 'files', coalesce(j.result->'files', '[]'::jsonb))), '[]') into jobs from studio.studio_jobs j
    where j.location_id = it.location_id and j.kind = 'studio.character_sheet' and j.payload->>'uploadId' = it.id::text;
  end if;
  out := out || jsonb_build_array(jsonb_build_object('kind', it.kind, 'locationId', it.location_id, 'id', it.id, 'objects', objs, 'jobs', jobs));
 end loop;
 return out;
end $$;

-- Remove the database rows of one purged item (server only, after its files are gone). Skips an item restored or re-binned later than the cutoff.
CREATE OR REPLACE FUNCTION studio.studio_bin_purge_finish(p_kind text, p_location_id text, p_id uuid, p_cutoff timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare ids uuid[]; uploads uuid[]; media uuid[]; jobs uuid[]; m uuid;
begin
 if p_kind = 'content' then
  perform 1 from studio.studio_records where location_id = p_location_id and id = p_id and kind = 'content' and bin_group is null and deleted_at <= p_cutoff for update;
  if not found then return false; end if;
  ids := array[p_id];
 elsif p_kind = 'library' then
  perform 1 from studio.studio_records where location_id = p_location_id and id = p_id and kind in ('reference', 'channel') and deleted_at <= p_cutoff for update;
  if not found then return false; end if;
  ids := array[p_id] || coalesce((select array_agg(s.id) from studio.studio_records s where s.location_id = p_location_id and s.bin_group = p_id and s.kind = 'content' and s.deleted_at is not null), '{}');
 elsif p_kind = 'upload' then
  perform 1 from studio.studio_uploads where location_id = p_location_id and id = p_id and deleted_at <= p_cutoff for update;
  if not found then return false; end if;
  ids := '{}';
 else raise exception 'Invalid bin item' using errcode = '22023'; end if;
 if p_kind = 'upload' then uploads := array[p_id];
 else select coalesce(array_agg(id), '{}') into uploads from studio.studio_uploads where location_id = p_location_id and record_id = any (ids); end if;
 select coalesce(array_agg(distinct x), '{}') into media from (
  select media_object_id x from studio.studio_uploads where location_id = p_location_id and id = any (uploads) and media_object_id is not null
  union select f.media_object_id from studio.studio_legacy_files f where f.location_id = p_location_id and f.record_id = any (ids) and f.media_object_id is not null
  union select fr.media_object_id from studio.studio_video_transcriptions t join studio.studio_video_frames fr on fr.location_id = t.location_id and fr.transcription_id = t.id where t.location_id = p_location_id and t.record_id = any (ids) and fr.media_object_id is not null) y;
 select coalesce(array_agg(id), '{}') into jobs from studio.studio_jobs where location_id = p_location_id and kind = 'studio.character_sheet' and status <> 'running'
  and (payload->>'recordId' = any (select unnest(ids)::text) or payload->>'uploadId' in (select unnest(uploads)::text));
 if p_kind <> 'upload' then
  delete from studio.studio_video_edit_messages where location_id = p_location_id and record_id = any (ids);
  delete from studio.studio_narration_runs where location_id = p_location_id and record_id = any (ids);
  delete from studio.studio_record_links where location_id = p_location_id and (source_id = any (ids) or target_id = any (ids));
  delete from studio.studio_legacy_files where location_id = p_location_id and record_id = any (ids);
  -- The retired per-source Knowledge row restricts deleting its record. Saved excerpts and citations are separate copies and stay.
  delete from studio.studio_knowledge_sources where location_id = p_location_id and id = any (ids);
 end if;
 delete from studio.studio_job_events where job_id = any (jobs);
 delete from studio.studio_jobs where id = any (jobs);
 delete from studio.studio_uploads where location_id = p_location_id and id = any (uploads);
 if p_kind <> 'upload' then delete from studio.studio_records where location_id = p_location_id and id = any (ids); end if;
 foreach m in array media loop
  begin delete from studio.studio_media_objects where location_id = p_location_id and id = m;
  exception when foreign_key_violation then null; end;   -- still used by something else: keep the row
 end loop;
 return true;
end $$;

REVOKE ALL ON FUNCTION studio.studio_library_cascade(text, uuid), studio.studio_library_delete_preview(text, text, text, uuid), studio.studio_library_delete(text, text, text, uuid, uuid[], boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_library_delete_preview(text, text, text, uuid), studio.studio_library_delete(text, text, text, uuid, uuid[], boolean) TO service_role;
