-- A fetched or changed connector item starts ONE agent job (like paste): a YouTube channel video whose transcript is an imported
-- Library item, read in place and cited by reference. No old stage is queued, the watch cursor stays the scheduler, the source
-- cursor records what was read, a replay returns the same run, and proposals stay in review without naming anyone.
DO $$
DECLARE loc text:='kb-update-sql'; actor text:='kb-update-owner'; token text:=repeat('f3',32);
 fixture jsonb; subject uuid; alerts uuid; video uuid:=gen_random_uuid(); wid uuid:=gen_random_uuid(); channel text:='UCuuuuuuuuuuuuuuuuuuuuuu';
 transcript text; quote text:='Frost alerts now go out when the orchard drops below 1°C for ten minutes.'; saved jsonb; job1 uuid; job2 uuid;
 claim jsonb; body jsonb; response jsonb; part_id uuid; receipt uuid; library_before integer; approved_before integer; src uuid; n integer; extra uuid;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBUPDATE');
 subject:=(fixture->>'subject')::uuid; alerts:=(fixture->>'alerts')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeAgentConversationVersion":1}'::jsonb WHERE id=(fixture->>'device')::uuid;
 transcript:='Welcome back to the orchard channel.'||E'\n\n'||quote||E'\n\n'||'We also talk about pruning calendars and soil samples at length in the second half.';
 PERFORM studio.studio_save_record(loc,video,'reference','Frost update video',jsonb_build_object('url','https://www.youtube.com/watch?v=abcdefghijk',
   'platform','youtube','format','video','transcript',transcript,'description','Short description'),0,actor);
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours)
 VALUES(loc,wid,subject,'youtube_channel',jsonb_build_object('channelId',channel,'channelTitle','Orchard channel'),'expert',24);
 SELECT id INTO src FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND studio.studio_knowledge_subject_sources.watch_id=wid AND kind='youtube_channel';
 ASSERT src IS NOT NULL,'The watch has a typed source';
 SELECT count(*) INTO library_before FROM studio.studio_records WHERE location_id=loc;
 SELECT count(*) INTO approved_before FROM studio.studio_knowledge_insights WHERE location_id=loc AND status='approved';

 job1:=studio.studio_queue_knowledge_intake(loc,'substo',actor,video,subject,wid,'expert');
 ASSERT job1 IS NOT NULL;
 ASSERT (SELECT payload->>'update'='true' AND payload->>'sourceKind'='watch' AND payload->>'authority'='expert' AND kind='studio.knowledge_agent' AND execution_target='device'
   FROM studio.studio_jobs WHERE id=job1);
 -- Replay: the same unchanged item returns the same run and queues nothing more.
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,video,subject,wid,'expert')=job1;
 ASSERT (SELECT count(*)=1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent' AND payload ? 'update');
 -- None of the previous stages was queued, and the Library gained nothing.
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind IN ('studio.import_knowledge','studio.knowledge_curate'));
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=library_before;
 -- The source cursor records the read; the scheduler can keep writing its own fields without losing it.
 ASSERT (SELECT cursor->'items'->video::text->>'job'=job1::text AND cursor ? 'lastReadAt' FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src);
 UPDATE studio.studio_knowledge_watches SET last_fingerprint=repeat('a',64),last_checked_at=clock_timestamp() WHERE location_id=loc AND id=wid;
 ASSERT (SELECT cursor->>'fingerprint'=repeat('a',64) AND cursor->'items'->video::text->>'job'=job1::text FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src),
   'The scheduler overwrote the read cursor';

 -- Run it: read the transcript and cite it by reference.
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-update","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=job1::text AND claim#>>'{payload,update}'='true',claim::text;
 body:=jsonb_build_object('workerId','kb-update','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_thread','input','{}'));
 ASSERT position(quote in response::text)>0,'The agent reads the transcript';
 ASSERT position('Short description' in response::text)=0;
 part_id:=(SELECT (p->>'partId')::uuid FROM jsonb_array_elements(response->'parts') p WHERE position(quote in p->>'text')>0 LIMIT 1);
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
   'requestKey','frost-video','operation','insert','targetTopicId',alerts,'text','Frost alerts go out when the orchard stays below 1°C for ten minutes.',
   'reason','The channel update states the new frost trigger.','evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',quote)))));
 receipt:=(response->>'proposalId')::uuid;
 SELECT jsonb_agg(p->>'partId') INTO response FROM jsonb_array_elements(
   studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_thread','input','{}'))->'parts') p;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','complete_intake','input',jsonb_build_object(
   'processedPartIds',response,'proposalIds',jsonb_build_array(receipt),'skipReason','The rest is about pruning and soil.')));
 ASSERT response->>'proposalCount'='1',response::text;
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0));
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body)='true';
 ASSERT (SELECT count(*)=1 AND bool_and(status='proposed' AND authority='expert') FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=job1);
 -- Nothing changed for readers: the proposal waits for review, so the approved set and the public view are unchanged.
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_insights WHERE location_id=loc AND status='approved')=approved_before;
 response:=studio.studio_knowledge_read(loc,subject,'search_knowledge',jsonb_build_object('query','frost below 1'),'public');
 ASSERT response::text NOT LIKE '%ten minutes%',response::text;
 -- The owner keeps it. Its evidence cites the imported video by reference, not a copy of the transcript.
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),receipt,'owner','{}')->>'status'='applied';
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_excerpts x ON x.location_id=e.location_id AND x.id=e.excerpt_id
   JOIN studio.studio_knowledge_subject_sources s ON s.location_id=x.location_id AND s.id=x.source_id
   WHERE e.location_id=loc AND s.kind='library_item' AND s.library_record_id=video AND x.content=quote AND e.authority='expert'),'Applied takeaway cites the video by reference';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND position('pruning calendars' in content)>0),'The transcript was copied into Knowledge';
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=library_before,'The run wrote Library records';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=job1
   AND (coalesce(reasoning,'')||coalesce(proposed_statement,'')) ~* 'owner (said|wrote)|you said|asked by');
 -- After success the same item still replays (no second run).
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,video,subject,wid,'expert')=job1;
 -- A changed transcript is a new read of the same source.
 UPDATE studio.studio_records SET payload=jsonb_set(payload,'{transcript}',to_jsonb(transcript||E'\n\nOne more correction.')),version=version+1 WHERE location_id=loc AND id=video;
 job2:=studio.studio_queue_knowledge_intake(loc,'substo',actor,video,subject,wid,'expert');
 ASSERT job2 IS NOT NULL AND job2<>job1;
 -- The authority must match the watch; a different authorizer is refused.
 BEGIN
   PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,video,subject,wid,'community');
   RAISE EXCEPTION 'Wrong authority accepted';
 EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
 -- Bounded: an empty source and an oversized one queue nothing; no ready Mac queues nothing; the open-run cap holds.
 extra:=gen_random_uuid();
 PERFORM studio.studio_save_record(loc,extra,'reference','Empty',jsonb_build_object('url','https://www.youtube.com/watch?v=emptyvideo01','platform','youtube','format','video','description','  '),0,actor);
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,extra,subject,wid,'expert') IS NULL;
 UPDATE studio.studio_devices SET report=report-'knowledgeAgentConversationVersion' WHERE id=(fixture->>'device')::uuid;
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,video,subject,wid,'expert')=job2,'A queued run is still returned';
 extra:=gen_random_uuid();
 PERFORM studio.studio_save_record(loc,extra,'reference','Other video',jsonb_build_object('url','https://www.youtube.com/watch?v=otherviddd1','platform','youtube','format','video','transcript','A different frost note.'),0,actor);
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,extra,subject,wid,'expert') IS NULL,'Queued without a ready device';
 UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentConversationVersion":1}'::jsonb WHERE id=(fixture->>'device')::uuid;
 FOR n IN 1..11 LOOP
   extra:=gen_random_uuid();
   PERFORM studio.studio_save_record(loc,extra,'reference','Video '||n,jsonb_build_object('url','https://www.youtube.com/watch?v=capvideo'||lpad(n::text,3,'0'),'platform','youtube','format','video','transcript','Cap note '||n),0,actor);
   ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,extra,subject,wid,'expert') IS NOT NULL OR n>=11,'Cap reached early at '||n;
 END LOOP;
 extra:=gen_random_uuid();
 PERFORM studio.studio_save_record(loc,extra,'reference','Over the cap',jsonb_build_object('url','https://www.youtube.com/watch?v=overthecap01','platform','youtube','format','video','transcript','One more frost note.'),0,actor);
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,extra,subject,wid,'expert') IS NULL,'The open-run cap did not hold';
 extra:=gen_random_uuid();
 PERFORM studio.studio_save_record(loc,extra,'reference','Huge',jsonb_build_object('url','https://www.youtube.com/watch?v=hugevideo001','platform','youtube','format','video','transcript',repeat('word ',50001)),0,actor);
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,extra,subject,wid,'expert') IS NULL;
 -- Another Location never reaches this subject.
 BEGIN
   PERFORM studio.studio_queue_knowledge_intake('discovery-foreign','substo',actor,video,subject,NULL,'community');
   RAISE EXCEPTION 'Cross-Location intake accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLSTATE='XX000' OR SQLERRM LIKE 'Cross-Location%' THEN RAISE; END IF; END;
END $$;
