-- A canonical frame can have several disjoint appearances. Older runs remain
-- available by their original frame and source unit IDs for existing citations.
CREATE FUNCTION studio.studio_valid_slide_occurrences(ranges jsonb, frame_time numeric) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE
 appearance jsonb;
 last_end numeric := -1;
 range_start numeric;
 range_end numeric;
 contains_frame boolean := false;
BEGIN
 IF jsonb_typeof(ranges) <> 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(ranges) NOT BETWEEN 1 AND 3600 THEN RETURN false; END IF;
 FOR appearance IN SELECT value FROM jsonb_array_elements(ranges) LOOP
  IF jsonb_typeof(appearance) <> 'object' OR jsonb_typeof(appearance->'start') IS DISTINCT FROM 'number'
     OR jsonb_typeof(appearance->'end') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  IF appearance - ARRAY['start','end'] <> '{}'::jsonb THEN RETURN false; END IF;
  range_start := (appearance->>'start')::numeric;
  range_end := (appearance->>'end')::numeric;
  IF range_start < 0 OR range_start <= last_end OR range_end <= range_start OR range_end > 7300 THEN RETURN false; END IF;
  contains_frame := contains_frame OR (frame_time >= range_start AND frame_time < range_end);
  last_end := range_end;
 END LOOP;
 RETURN contains_frame;
END $$;
REVOKE ALL ON FUNCTION studio.studio_valid_slide_occurrences(jsonb,numeric) FROM PUBLIC;

ALTER TABLE studio.studio_video_frames ADD COLUMN occurrences jsonb
 CHECK (occurrences IS NULL OR studio.studio_valid_slide_occurrences(occurrences,time_seconds));

DO $migration$
DECLARE def text; patched text; prior text;
BEGIN
 def := pg_get_functiondef('studio.studio_video_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched := replace(def, 'octet_length(p_body::text)>32768',
  'octet_length(p_body::text)>(case when p_operation=''video_frames_reserve'' then 262144 else 32768 end)');
 IF patched = def THEN RAISE EXCEPTION 'Missing video command size limit'; END IF;

 prior := patched;
 patched := replace(patched, $old$'sceneEnd','ocr'$old$, $new$'sceneEnd','occurrences','ocr'$new$);
 patched := replace(patched, $old$audio_context=fr->>'audioContext',$old$,
  $new$audio_context=fr->>'audioContext',occurrences=fr->'occurrences',$new$);
 patched := replace(patched, $old$scene_end,ocr_text,audio_context,selection,sha256,byte_size,content_type,object_key,status)$old$,
  $new$scene_end,ocr_text,audio_context,selection,sha256,byte_size,content_type,object_key,status,occurrences)$new$);
 patched := replace(patched, $old$(fr->>'sha256')||'.jpg','pending');$old$,
  $new$(fr->>'sha256')||'.jpg','pending',fr->'occurrences');$new$);
 IF patched = prior THEN RAISE EXCEPTION 'Missing frame reservation'; END IF;

 prior := patched;
 patched := replace(patched, $old$   if (select count(*) from studio.studio_video_frames where location_id=d.location_id and transcription_id=t.id)+jsonb_array_length(p_body->'frames')>200 then raise exception 'Too many frames' using errcode='22023'; end if;
$old$, '');
 IF patched = prior THEN RAISE EXCEPTION 'Missing duplicate frame count check'; END IF;
 -- The primary key plus the bounded index range already caps rows at 200.
 -- Comparing occurrence metadata on replay prevents a verified row from
 -- accepting a different visual grouping under the same reservation.
 prior := patched;
 patched := replace(patched, $old$if f.sha256<>fr->>'sha256' then$old$,
  $new$if f.sha256<>fr->>'sha256' or f.occurrences is distinct from fr->'occurrences' then$new$);
 IF patched = prior THEN RAISE EXCEPTION 'Missing verified frame comparison'; END IF;

 prior := patched;
 patched := replace(patched, $old$and status='queued' and run_after<=clock_timestamp() order by (jsonb_typeof(payload->'gate')='object'),created_at$old$,
  $new$and status='queued' and run_after<=clock_timestamp()
     and (payload->>'slidesVersion' is null or d.report->>'slidesVersion'=payload->>'slidesVersion')
    order by (jsonb_typeof(payload->'gate')='object'),created_at$new$);
 IF patched = prior THEN RAISE EXCEPTION 'Missing video claim order'; END IF;

 prior := patched;
 patched := replace(patched, $old$'frameIndex',f.frame_index)))$old$,
  $new$'frameIndex',f.frame_index,'occurrences',f.occurrences)))$new$);
 IF patched = prior THEN RAISE EXCEPTION 'Missing slide source units'; END IF;
 EXECUTE patched;
END $migration$;

DO $migration$
DECLARE def text; patched text; prior text;
BEGIN
 def := pg_get_functiondef('studio.studio_video_pick_device(text,text,text)'::regprocedure);
 patched := replace(def, $old$order by x.seen_at desc nulls last limit 1 for share$old$,
  $new$order by (x.report->>'slidesVersion'='1') desc nulls last, x.seen_at desc nulls last limit 1 for share$new$);
 IF patched = def THEN RAISE EXCEPTION 'Missing video device order'; END IF;
 EXECUTE patched;

 def := pg_get_functiondef('studio.studio_enqueue_video_pass(text,text,text,jsonb)'::regprocedure);
 patched := replace(def, ' insert into studio.studio_video_transcriptions(location_id',
  $new$ if not exists(select 1 from studio.studio_devices x where x.id=dev and x.report->>'slidesVersion'='1') then
  raise exception 'Update the Mac companion to redo slides' using errcode='VT004';
 end if;
 insert into studio.studio_video_transcriptions(location_id$new$);
 IF patched = def THEN RAISE EXCEPTION 'Missing slide run insert'; END IF;

 prior := patched;
 patched := replace(patched, $old$'gate',null,'pass','slides','limits'$old$,
  $new$'gate',null,'pass','slides','slidesVersion',1,'limits'$new$);
 IF patched = prior THEN RAISE EXCEPTION 'Missing slide job payload'; END IF;
 EXECUTE patched;
END $migration$;
