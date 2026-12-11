-- Delete forever: remove an item that is already in the Bin now instead of waiting for the nightly purge.
-- Same order as the purge: the server removes stored files first, then these functions remove the rows. Kept scripts were never binned, so they are untouched.
-- Persist the point of no return before touching external media. Failed purges can be retried
-- immediately by a member or by the nightly job, without restoring a partially deleted item.
ALTER TABLE studio.studio_records ADD COLUMN bin_purge_started boolean NOT NULL DEFAULT false;
ALTER TABLE studio.studio_uploads ADD COLUMN bin_purge_started boolean NOT NULL DEFAULT false;

CREATE FUNCTION studio.studio_bin_block_purge_restore() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
begin
 if OLD.bin_purge_started and NEW.deleted_at is null then
  raise exception 'Permanent deletion already started' using errcode = 'BN003';
 end if;
 return NEW;
end $$;

CREATE TRIGGER studio_records_bin_purge_restore BEFORE UPDATE OF deleted_at ON studio.studio_records
 FOR EACH ROW EXECUTE FUNCTION studio.studio_bin_block_purge_restore();
CREATE TRIGGER studio_uploads_bin_purge_restore BEFORE UPDATE OF deleted_at ON studio.studio_uploads
 FOR EACH ROW EXECUTE FUNCTION studio.studio_bin_block_purge_restore();

CREATE FUNCTION studio.studio_bin_plan_item(p_location_id text, p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
declare objs jsonb; jobs jsonb; ids uuid[] := '{}'; uploads uuid[];
begin
 if p_kind in ('content', 'library') then
  ids := array[p_id] || coalesce((select array_agg(s.id) from studio.studio_records s where s.location_id = p_location_id and s.bin_group = p_id and s.kind = 'content' and s.deleted_at is not null), '{}');
  select coalesce(array_agg(id), '{}') into uploads from studio.studio_uploads where location_id = p_location_id and record_id = any (ids);
 elsif p_kind = 'upload' then
  uploads := array[p_id];
 else raise exception 'Invalid bin item' using errcode = '22023'; end if;

 -- An object may be attached to a kept script, a separate source, or Knowledge.
 -- Only purge an object if every reference to its bucket/key belongs to this cascade.
 with refs as (
  select u.bucket_id b, u.object_key k, u.id = any (uploads) removing
   from studio.studio_uploads u where u.location_id = p_location_id
  union all
  select m.bucket_id, m.object_key, u.id = any (uploads)
   from studio.studio_uploads u join studio.studio_media_objects m on m.id = u.media_object_id and m.location_id = u.location_id
   where u.location_id = p_location_id
  union all
  select m.bucket_id, m.object_key, f.record_id = any (ids)
   from studio.studio_legacy_files f join studio.studio_media_objects m on m.id = f.media_object_id and m.location_id = f.location_id
   where f.location_id = p_location_id
  union all
  select fr.bucket_id, fr.object_key, t.record_id = any (ids)
   from studio.studio_video_frames fr join studio.studio_video_transcriptions t on t.id = fr.transcription_id and t.location_id = fr.location_id
   where fr.location_id = p_location_id
  union all
  select m.bucket_id, m.object_key, t.record_id = any (ids)
   from studio.studio_video_frames fr join studio.studio_video_transcriptions t on t.id = fr.transcription_id and t.location_id = fr.location_id
   join studio.studio_media_objects m on m.id = fr.media_object_id and m.location_id = fr.location_id
   where fr.location_id = p_location_id
  union all
  select l.bucket_id, l.object_key, false from studio.studio_knowledge_media_links l where l.location_id = p_location_id
  union all
  select m.bucket_id, m.object_key, false
   from studio.studio_knowledge_media_links l join studio.studio_media_objects m on m.id = l.media_object_id and m.location_id = l.location_id
   where l.location_id = p_location_id
  union all
  select l.bucket_id, l.object_key, f.record_id = any (ids)
   from studio.studio_legacy_media_transfers l join studio.studio_legacy_files f on f.location_id = l.location_id and f.id = l.file_id
   where l.location_id = p_location_id
  union all
  select m.bucket_id, m.object_key, f.record_id = any (ids)
   from studio.studio_legacy_media_transfers l join studio.studio_legacy_files f on f.location_id = l.location_id and f.id = l.file_id
   join studio.studio_media_objects m on m.id = l.media_object_id and m.location_id = l.location_id
   where l.location_id = p_location_id
 ), exclusive as (
  select b, k from refs where b is not null group by b, k having bool_and(removing is true)
 )
 select coalesce(jsonb_agg(jsonb_build_object('bucket', b, 'key', k)), '[]') into objs from exclusive;

 select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'userId', j.created_by_clerk_user_id, 'files', coalesce(j.result->'files', '[]'::jsonb))), '[]') into jobs
  from studio.studio_jobs j where j.location_id = p_location_id and j.kind = 'studio.character_sheet'
   and (j.payload->>'recordId' = any (select unnest(ids)::text) or j.payload->>'uploadId' = any (select unnest(uploads)::text));
 return jsonb_build_object('kind', p_kind, 'locationId', p_location_id, 'id', p_id, 'objects', objs, 'jobs', jobs);
end $$;

-- List IDs only. The claim RPC builds each current media plan after acquiring the lock.
CREATE FUNCTION studio.studio_bin_purge_candidates(p_cutoff timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 if p_limit is null or p_limit not between 1 and 200 then raise exception 'Invalid limit' using errcode = '22023'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('kind', it.kind, 'locationId', it.location_id, 'id', it.id) order by it.deleted_at) from (
  select 'content'::text kind, r.location_id, r.id, r.deleted_at from studio.studio_records r where r.kind = 'content' and r.bin_group is null and r.deleted_at is not null and (r.deleted_at <= p_cutoff or r.bin_purge_started)
  union all
  select 'library', r.location_id, r.id, r.deleted_at from studio.studio_records r where r.kind in ('reference', 'channel') and r.deleted_at is not null and (r.deleted_at <= p_cutoff or r.bin_purge_started)
  union all
  select 'upload', u.location_id, u.id, u.deleted_at from studio.studio_uploads u join studio.studio_records r on r.location_id = u.location_id and r.id = u.record_id
   where u.deleted_at is not null and (u.deleted_at <= p_cutoff or u.bin_purge_started) and r.deleted_at is null
  order by 4, 3 limit p_limit
 ) it), '[]'::jsonb);
end $$;

-- Select and mark in one transaction. UPDATE locks the row against a concurrent restore.
CREATE FUNCTION studio.studio_bin_claim_purge(p_location_id text, p_kind text, p_id uuid, p_cutoff timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 if p_kind = 'upload' then
  -- Follow the record -> upload lock order used when purging a whole piece.
  perform 1 from studio.studio_records r join studio.studio_uploads u on u.location_id = r.location_id and u.record_id = r.id
   where u.location_id = p_location_id and u.id = p_id and r.deleted_at is null for update of r;
  if not found then return null; end if;
  update studio.studio_uploads set bin_purge_started = true where location_id = p_location_id and id = p_id
   and deleted_at is not null and (deleted_at <= p_cutoff or bin_purge_started);
 else
  update studio.studio_records set bin_purge_started = true where location_id = p_location_id and id = p_id
   and deleted_at is not null and (deleted_at <= p_cutoff or bin_purge_started)
   and ((p_kind = 'content' and kind = 'content' and bin_group is null) or (p_kind = 'library' and kind in ('reference', 'channel')));
 end if;
 if not found then return null; end if;
 return studio.studio_bin_plan_item(p_location_id, p_kind, p_id);
end $$;

CREATE FUNCTION studio.studio_bin_item_plan(p_location_id text, p_actor_app text, p_clerk_user_id text, p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
 return studio.studio_bin_claim_purge(p_location_id, p_kind, p_id, clock_timestamp());
end $$;

-- Apply the same keep choices and claim the source before committing the change.
CREATE FUNCTION studio.studio_library_begin_delete_forever(p_location_id text, p_actor_app text, p_clerk_user_id text, p_id uuid, p_keep_scripts uuid[], p_keep_knowledge boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 if not studio.studio_library_delete(p_location_id, p_actor_app, p_clerk_user_id, p_id, p_keep_scripts, p_keep_knowledge) then return null; end if;
 return studio.studio_bin_claim_purge(p_location_id, 'library', p_id, clock_timestamp());
end $$;

-- Finish only a claimed item, even if its 30-day retention has yet to expire.
CREATE FUNCTION studio.studio_bin_finish_claimed_purge(p_location_id text, p_kind text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare cutoff timestamptz;
begin
 if p_kind = 'upload' then
  select deleted_at into cutoff from studio.studio_uploads where location_id = p_location_id and id = p_id and bin_purge_started for update;
 else
  select deleted_at into cutoff from studio.studio_records where location_id = p_location_id and id = p_id and bin_purge_started for update;
 end if;
 if cutoff is null then return false; end if;
 return studio.studio_bin_purge_finish(p_kind, p_location_id, p_id, cutoff);
end $$;

REVOKE ALL ON FUNCTION studio.studio_bin_purge_candidates(timestamptz, integer), studio.studio_bin_plan_item(text, text, uuid), studio.studio_bin_claim_purge(text, text, uuid, timestamptz),
  studio.studio_bin_item_plan(text, text, text, text, uuid), studio.studio_bin_finish_claimed_purge(text, text, uuid),
  studio.studio_library_begin_delete_forever(text, text, text, uuid, uuid[], boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_bin_purge_candidates(timestamptz, integer), studio.studio_bin_claim_purge(text, text, uuid, timestamptz),
  studio.studio_bin_item_plan(text, text, text, text, uuid), studio.studio_bin_finish_claimed_purge(text, text, uuid),
  studio.studio_library_begin_delete_forever(text, text, text, uuid, uuid[], boolean) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_list_bin(p_location_id text, p_actor_app text, p_clerk_user_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
 return coalesce((select jsonb_agg(x order by x->>'deletedAt' desc) from (
  select jsonb_build_object('kind', 'content', 'id', r.id, 'name', r.title, 'deletedAt', r.deleted_at, 'purgeStarted', r.bin_purge_started, 'detail',
    (select count(*) from studio.studio_uploads u where u.location_id = r.location_id and u.record_id = r.id and u.status = 'uploaded')) x
   from studio.studio_records r where r.location_id = p_location_id and r.kind = 'content' and r.deleted_at is not null and r.bin_group is null
  union all
  select jsonb_build_object('kind', 'library', 'id', r.id, 'name', r.title, 'deletedAt', r.deleted_at, 'purgeStarted', r.bin_purge_started, 'detail',
    concat_ws(' · ', case r.kind when 'channel' then 'Watched channel' else 'Library source' end,
      (select case count(*) when 0 then null when 1 then '1 script' else count(*) || ' scripts' end from studio.studio_records s where s.location_id = r.location_id and s.bin_group = r.id and s.kind = 'content')))
   from studio.studio_records r where r.location_id = p_location_id and r.kind in ('reference', 'channel') and r.deleted_at is not null
  union all
  select jsonb_build_object('kind', 'upload', 'id', u.id, 'name', u.original_filename, 'deletedAt', u.deleted_at, 'purgeStarted', u.bin_purge_started, 'detail', p.title)
   from studio.studio_uploads u join studio.studio_records p on p.location_id = u.location_id and p.id = u.record_id
   where u.location_id = p_location_id and u.deleted_at is not null and p.deleted_at is null
 ) s), '[]'::jsonb);
end $$;
