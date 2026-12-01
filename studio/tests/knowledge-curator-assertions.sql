-- Model and transcript fixtures only. Calls real import, routed Mac completion, and Curator save commands.
CREATE FUNCTION pg_temp.lease_curator_fixture(p_job uuid,p_lease uuid) RETURNS void LANGUAGE sql AS $$
 UPDATE studio.studio_jobs SET status='running',attempts=1,lease_owner='curator-fixture',lease_token=p_lease,
   lease_expires_at=clock_timestamp()+interval '2 minutes' WHERE id=p_job
$$;

DO $$
DECLARE loc text:='curator-fixture-location'; other text:='curator-fixture-other'; actor text:='curator-fixture-owner';
 src uuid:=gen_random_uuid(); official_src uuid:=gen_random_uuid(); revision_src uuid:=gen_random_uuid();
 ask_src uuid:=gen_random_uuid(); conflict_src uuid:=gen_random_uuid(); manual_src uuid:=gen_random_uuid();
 ask_watch uuid:=gen_random_uuid(); manual_ask_src uuid:=gen_random_uuid();
 subject uuid; other_subject uuid; watch_id uuid:=gen_random_uuid(); other_candidate uuid:=gen_random_uuid();
 device uuid; token text:=encode(sha256(convert_to(actor,'UTF8')),'hex');
 j uuid; curator uuid; outline uuid; lease uuid:=gen_random_uuid(); review studio.studio_idea_reviews%rowtype;
 child uuid; save_job uuid; snap jsonb; out jsonb; body jsonb; batch jsonb; selection jsonb; auto_ids text[];
 known uuid; original_version bigint; target uuid; finding jsonb;
 route jsonb:='{"requested":{"kind":"device_codex","model":null},"candidates":[{"kind":"device_codex","model":null}]}';
 batch_count int; indexed record; fixture jsonb; row_data record;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Curator fixture',actor);
 PERFORM studio.studio_create_substo_location(other,'Another Location','curator-other-owner');
 device:=pg_temp.pair_text_device(loc,actor,'CURATERT',token);
 UPDATE studio.studio_devices SET report=report||'{"knowledgeCurationVersion":1,"knowledgeOutlineVersion":2}' WHERE id=device;
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'AI services','market',studio.studio_knowledge_lenses())->>'topicId')::uuid;
 other_subject:=(studio.studio_create_knowledge_subject(other,'substo','curator-other-owner',gen_random_uuid(),'AI services','market',studio.studio_knowledge_lenses())->>'topicId')::uuid;
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,NULL,'AI employees');
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours)
 VALUES(loc,watch_id,subject,'youtube_channel','{"channelId":"UCbbbbbbbbbbbbbbbbbbbbbb"}','expert',24),
 (loc,ask_watch,subject,'web_page','{"url":"https://example.test/ask"}','expert',24);
 ASSERT (SELECT NOT trust_auto_apply FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=ask_watch);
 UPDATE studio.studio_knowledge_watches SET trust_auto_apply=true WHERE location_id=loc AND id=watch_id;
 ASSERT NOT has_function_privilege('authenticated','studio.studio_save_knowledge_curator(uuid,text,uuid,text[])','execute');
 ASSERT NOT has_function_privilege('service_role','studio.studio_enqueue_text_before_curator(text,text,text,text,jsonb)','execute');

 -- Representative excerpt from “This Claude Business Will Make You $1M (with Zero Employees)”.
 -- Lines reproduce the supplied fixture substance. Speaker claims are retained as attributed, unverified claims.
 fixture:='[
  {"lens":"offer","kind":"claim","quote":"Seven AI employees: a fast website, AI reactivation by text, reviews and referrals, website lead nurture, an AI voice receptionist, an AI closing coach, and AI ads Rainmaker.","statement":"The creator offers seven AI employees for local businesses.","basis":"speaker_claim"},
  {"lens":"audience","kind":"claim","quote":"High-ticket local services, franchises over independents.","statement":"The creator targets high-ticket local services and prefers franchises to independents.","basis":"speaker_claim"},
  {"lens":"tactic","kind":"method","quote":"Use fifth-grade reading level, call out the market in the first line, use high-contrast images, and sell results not features.","statement":"The creator recommends plain language, calling out the market early, high-contrast images and selling outcomes.","basis":"advice"},
  {"lens":"result","kind":"example","quote":"My partner Jason took an electrician from $4k to $11k per month in 30 days.","statement":"The speaker claims partner Jason took an electrician from $4k to $11k per month in 30 days.","basis":"speaker_claim"},
  {"lens":"statistic","kind":"claim","quote":"62% of calls are missed.","statement":"The creator claims that 62% of calls are missed, without an independent source.","basis":"speaker_claim"},
  {"lens":"feature","kind":"claim","quote":"The AI voice receptionist answers and routes incoming calls.","statement":"The AI voice receptionist answers and routes incoming calls.","basis":"speaker_claim"}
 ]';
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES
 (loc,src,'reference','This Claude Business Will Make You $1M (with Zero Employees)',
  jsonb_build_object('transcript',(SELECT string_agg(x->>'quote',E'\n' ORDER BY ord) FROM jsonb_array_elements(fixture) WITH ORDINALITY t(x,ord)))),
 (loc,official_src,'reference','Official receptionist docs',jsonb_build_object('description',fixture#>>'{5,quote}')),
 (loc,revision_src,'reference','Updated receptionist docs','{"description":"The AI voice receptionist answers and routes incoming calls and now handles transfers."}'),
 (loc,ask_src,'reference','Ask source',jsonb_build_object('description',fixture#>>'{4,quote}')),
 (loc,conflict_src,'reference','Conflicting receptionist docs','{"description":"The AI voice receptionist cannot handle transfers."}'),
 (loc,manual_src,'reference','Manual reference',jsonb_build_object('description',fixture#>>'{3,quote}')),
 (loc,manual_ask_src,'reference','Manual proposal reference',jsonb_build_object('description',fixture#>>'{1,quote}'));
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES(other,src,'reference','Foreign fixture','{}');
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES(other,src,'{}',1,1);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens)
 VALUES(other,other_candidate,src,other_subject,'approved',fixture#>>'{5,statement}','{"kind":"claim"}','feature');

 -- Auto add/corroborate/revise, ask proposal, auto-source contradiction and explicit manual approval.
 FOR indexed IN SELECT * FROM (VALUES (1,official_src,'expert',watch_id),(2,src,'expert',watch_id),(3,revision_src,'expert',watch_id),
   (4,ask_src,'expert',ask_watch),(5,conflict_src,'expert',watch_id),(6,manual_src,'community',NULL::uuid),(7,manual_ask_src,'community',NULL::uuid))
   AS cases(step,record_id,authority,watch) ORDER BY step LOOP
  j:=studio.studio_queue_knowledge_intake(loc,'substo',actor,indexed.record_id,subject,indexed.watch,indexed.authority);
  ASSERT j=studio.studio_queue_knowledge_intake(loc,'substo',actor,indexed.record_id,subject,indexed.watch,indexed.authority);
  PERFORM pg_temp.lease_curator_fixture(j,lease);
  outline:=(studio.studio_start_import_knowledge(j,'curator-fixture',lease)->>'outlineId')::uuid;
  ASSERT outline IS NOT NULL;
  ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND payload->>'outlineId'=outline::text);
  BEGIN
   PERFORM studio.studio_queue_knowledge_curate(loc,'substo',actor,outline,subject,NULL,'community');
   RAISE EXCEPTION 'Manual action admitted unfinished extraction';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
   SELECT * INTO STRICT review FROM studio.studio_curator_outline_batches(loc,outline);
   PERFORM pg_temp.lease_curator_fixture(review.job_id,lease);
   snap:=review.snapshot;
   selection:=CASE indexed.step WHEN 1 THEN jsonb_build_array(fixture->5) WHEN 2 THEN fixture
    WHEN 4 THEN jsonb_build_array(fixture->4)
    WHEN 5 THEN '[{"lens":"feature","kind":"claim","quote":"The AI voice receptionist cannot handle transfers.","statement":"The AI voice receptionist cannot handle transfers.","basis":"speaker_claim"}]'
    WHEN 6 THEN jsonb_build_array(fixture->3)
    WHEN 7 THEN jsonb_build_array(fixture->1)
    ELSE '[{"lens":"feature","kind":"claim","quote":"The AI voice receptionist answers and routes incoming calls and now handles transfers.","statement":"The AI voice receptionist answers and routes incoming calls and now handles transfers.","basis":"speaker_claim"}]' END;
   SELECT jsonb_build_object('findings',jsonb_agg(jsonb_build_object('kind',f->>'kind','unitId',snap#>>'{units,0,id}',
     'statement',f->>'statement','quote',f->>'quote','suggestedTopic','AI employees','topicPath','["AI employees"]'::jsonb,
     'curation',jsonb_build_object('featured',false,'use','Understand the offer','basis',f->>'basis','equivalentPoint',NULL)) ORDER BY n))
   INTO out FROM jsonb_array_elements(selection) WITH ORDINALITY s(f,n);
   body:=jsonb_build_object('workerId','curator-fixture','jobId',review.job_id,'leaseToken',lease);
   ASSERT studio.studio_text_device_command(token,'substo','complete',body||jsonb_build_object('result',
     jsonb_build_object('output',out,'provider','codex','model','native-default')))='true';
  END;
  SELECT id INTO STRICT curator FROM studio.studio_jobs WHERE location_id=loc AND payload->>'outlineId'=outline::text;
  ASSERT curator=studio.studio_queue_knowledge_curate(loc,'substo',actor,outline,subject,indexed.watch,indexed.authority);
  BEGIN
   PERFORM studio.studio_queue_knowledge_curate(loc,'substo',actor,outline,other_subject,NULL,'community');
   RAISE EXCEPTION 'Foreign subject accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
   PERFORM studio.studio_queue_knowledge_curate(other,'substo','curator-other-owner',outline,other_subject,NULL,'community');
   RAISE EXCEPTION 'Foreign outline accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  IF indexed.step=2 THEN
   UPDATE studio.studio_records SET payload=payload||'{"aiSummary":"Summary"}',version=version+1 WHERE location_id=loc AND id=src;
   ASSERT j=studio.studio_queue_knowledge_intake(loc,'substo',actor,src,subject,watch_id,'expert');
   ASSERT studio.studio_queue_knowledge_curate(loc,'substo',actor,outline,subject,NULL,'community')<>curator;
  END IF;
  IF indexed.step=6 THEN
   curator:=studio.studio_queue_knowledge_curate(loc,'substo',actor,outline,subject,NULL,'community',true);
  END IF;
  PERFORM pg_temp.lease_curator_fixture(curator,lease);
  snap:=studio.studio_prepare_knowledge_curator(curator,'curator-fixture',lease)->'snapshot';
  ASSERT jsonb_array_length(snap->'findings')=jsonb_array_length(selection);
  ASSERT snap#>'{subject,topics}' @> '[["AI employees"]]'::jsonb;
  ASSERT NOT (snap->'findings') @> jsonb_build_array(jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('id',other_candidate))));
  SELECT jsonb_agg((snap-'findings')||jsonb_build_object('findings',part) ORDER BY grp) INTO batch
   FROM (SELECT (n-1)/4 AS grp,jsonb_agg(f ORDER BY n) AS part FROM jsonb_array_elements(snap->'findings') WITH ORDINALITY s(f,n)
    GROUP BY (n-1)/4) batches;
  IF indexed.step=1 THEN
   BEGIN
    PERFORM studio.studio_admit_knowledge_curator_batches(curator,'curator-fixture',lease,batch,route);
    RAISE EXCEPTION 'Old companion accepted Curator';
   EXCEPTION WHEN SQLSTATE 'P2020' THEN NULL; END;
   UPDATE studio.studio_devices SET report=report||'{"knowledgeCuratorVersion":1}' WHERE id=device;
  END IF;
  batch_count:=studio.studio_admit_knowledge_curator_batches(curator,'curator-fixture',lease,batch,route);
  ASSERT batch_count=jsonb_array_length(batch);
  ASSERT studio.studio_admit_knowledge_curator_batches(curator,'curator-fixture',lease,'[]',route)=batch_count;
  FOR batch IN SELECT value FROM jsonb_array_elements(batch) LOOP
   child:=md5(curator::text||':'||(SELECT string_agg(f->>'id',',' ORDER BY n)
     FROM jsonb_array_elements(batch->'findings') WITH ORDINALITY s(f,n)))::uuid;
   SELECT * INTO STRICT review FROM studio.studio_idea_reviews WHERE location_id=loc AND request_id=child;
   ASSERT review.prompt_version='studio.knowledge-curate.v1';
   ASSERT (SELECT device_id=device AND kind='studio.text_run' FROM studio.studio_jobs WHERE id=review.job_id);
   out:='{"decisions":[]}'; auto_ids:=ARRAY[]::text[];
   FOR finding IN SELECT value FROM jsonb_array_elements(batch->'findings') LOOP
    SELECT * INTO STRICT row_data FROM jsonb_array_elements(selection) WHERE value->>'statement'=finding->>'statement';
    target:=CASE WHEN indexed.step IN (2,3,5) AND row_data.value->>'lens'='feature' THEN known END;
    IF target IS NOT NULL THEN
     ASSERT finding->'candidates' @> jsonb_build_array(jsonb_build_object('id',known));
     SELECT version INTO original_version FROM studio.studio_knowledge_insights WHERE id=known;
    END IF;
    out:=jsonb_set(out,'{decisions}',(out->'decisions')||jsonb_build_array(jsonb_build_object(
      'finding_id',finding->>'id','candidate_id',target,'topic_path','["AI employees"]'::jsonb,'lens',row_data.value->>'lens',
      'action',CASE WHEN indexed.step=3 THEN 'revise' WHEN indexed.step=5 THEN 'contradict' WHEN target IS NOT NULL THEN 'corroborate' ELSE 'add' END,
      'entities','[{"kind":"product","name":"AI voice receptionist","role":"about"}]'::jsonb,'reasoning','Fixture decision.')));
    -- Deliberately request auto for every finding to test the SQL recheck.
    auto_ids:=array_append(auto_ids,finding->>'id');
   END LOOP;
   PERFORM pg_temp.lease_curator_fixture(review.job_id,lease);
   body:=jsonb_build_object('workerId','curator-fixture','jobId',review.job_id,'leaseToken',lease);
   BEGIN
    PERFORM studio.studio_text_device_command(token,'substo','complete',body||jsonb_build_object('result',jsonb_build_object(
     'output',jsonb_set(jsonb_set(out,'{decisions,0,action}','"revise"'),'{decisions,0,candidate_id}',to_jsonb(other_candidate)),
     'provider','codex','model','native-default')));
    RAISE EXCEPTION 'Out-of-snapshot or foreign candidate accepted';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   ASSERT studio.studio_text_device_command(token,'substo','complete',body||jsonb_build_object('result',
     jsonb_build_object('output',out,'provider','codex','model','native-default')))='true';
   SELECT id INTO STRICT save_job FROM studio.studio_jobs WHERE location_id=loc AND payload->>'curatorReviewId'=review.id::text;
   PERFORM pg_temp.lease_curator_fixture(save_job,lease);
   out:=studio.studio_save_knowledge_curator(save_job,'curator-fixture',lease,auto_ids);
   ASSERT (out->>'inserted')::integer=jsonb_array_length(batch->'findings');
   ASSERT studio.studio_save_knowledge_curator(save_job,'curator-fixture',lease,auto_ids) @> '{"inserted":0,"autoApplied":0}';
   IF indexed.step=6 THEN ASSERT (out->>'ownerApplied')::integer=1; END IF;
  END LOOP;
  IF indexed.step=1 THEN
   SELECT (decision->>'newInsightId')::uuid INTO STRICT known FROM studio.studio_knowledge_updates WHERE location_id=loc;
   ASSERT known IS NOT NULL;
  ELSIF indexed.step=3 THEN
   ASSERT (SELECT status='superseded' AND superseded_by IS NOT NULL FROM studio.studio_knowledge_insights WHERE id=known);
   SELECT superseded_by INTO known FROM studio.studio_knowledge_insights WHERE id=known;
  ELSIF indexed.step=2 THEN
   ASSERT (SELECT status='auto_applied' AND target_version=original_version AND evidence_refs#>>'{0,watchId}'=watch_id::text
    FROM studio.studio_knowledge_updates WHERE location_id=loc AND action='corroborate');
  END IF;
 END LOOP;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_updates WHERE location_id=loc)=12;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_updates WHERE location_id=loc AND status='auto_applied')=8;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_updates WHERE location_id=loc AND status='proposed' AND authority='expert')=2;
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND action='contradict' AND status='proposed');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND status='proposed' AND evidence_refs#>>'{0,watchId}'=ask_watch::text);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND evidence_refs#>>'{0,sourceId}'=manual_ask_src::text AND status='proposed');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND proposed_lens='offer' AND status='auto_applied');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_evidence WHERE location_id=loc AND authority='expert'
  AND payload->>'quote'=fixture#>>'{5,quote}' AND payload->>'evidence_type'='speech');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND proposed_lens='result'
  AND proposed_statement LIKE '%speaker claims%' AND evidence_refs#>>'{0,citation,quote}'=fixture#>>'{3,quote}'
  AND evidence_refs#>>'{0,citation,basis}'='speaker_claim');
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_ai_attempts WHERE location_id=loc);
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=other);
END $$;

-- An approved-channel discovery attaches the watch to gated transcription. No import is queued until the transcript commits.
DO $$
DECLARE loc text:='curator-discovery-location'; actor text:='curator-discovery-owner'; fixture_schedule uuid:=gen_random_uuid();
 channel text:='UCbbbbbbbbbbbbbbbbbbbbbb'; video text:='curator001A'; token text:=encode(sha256(convert_to(actor,'UTF8')),'hex');
 auth_version uuid:=gen_random_uuid(); subject uuid; watch_id uuid:=gen_random_uuid(); discovery uuid; discovery_job uuid;
 device uuid; t uuid; src uuid; transcription_job uuid; lease uuid:=gen_random_uuid();
 schedule studio.studio_schedule_recurring%rowtype; execution jsonb; videos jsonb; body jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Watch discovery fixture',actor);
 device:=pg_temp.pair_video_device(loc,actor,'CURATERV',token);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'AI ads','market',studio.studio_knowledge_lenses())->>'topicId')::uuid;
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours)
 VALUES(loc,watch_id,subject,'youtube_channel',jsonb_build_object('channelId',channel),'expert',24);
 INSERT INTO studio.platform_google_youtube_connections(app,clerk_user_id,client_id,refresh_cipher,granted_scopes,version)
 VALUES('substo',actor,'client','{"ciphertext":"sealed","iv":"iv","authTag":"tag","keyId":"v1"}',ARRAY['https://www.googleapis.com/auth/youtube.readonly'],auth_version);
 INSERT INTO studio.studio_youtube_channels(location_id,channel_id,label,approved_by) VALUES(loc,channel,'Approved creator',actor);
 PERFORM studio.studio_save_schedule(loc,fixture_schedule,0,'substo',actor,'youtube-discovery','Watch the creator',24,'09:00');
 PERFORM studio.studio_enable_youtube_schedule(loc,'substo',actor,fixture_schedule,1,0,gen_random_uuid(),auth_version,'approved_channel',channel,'Approved creator',true);
 UPDATE studio.studio_schedule_recurring SET next_run_at=clock_timestamp()-interval '1 minute'
  WHERE location_id=loc AND studio_schedule_recurring.schedule_id=fixture_schedule RETURNING * INTO schedule;
 execution:=studio.studio_dispatch_schedule(loc,fixture_schedule,schedule.activation_token,schedule.next_run_at,true);
 SELECT youtube_run_id,job_id INTO STRICT discovery,discovery_job FROM studio.studio_schedule_executions WHERE id=(execution->>'executionId')::uuid;
 PERFORM pg_temp.lease_curator_fixture(discovery_job,lease);
 PERFORM studio.studio_begin_youtube_discovery(loc,discovery,discovery_job,'curator-fixture',lease);
 PERFORM studio.studio_finish_youtube_discovery(loc,discovery,discovery_job,'curator-fixture',lease,jsonb_build_array(video));
 videos:=studio.studio_enqueue_discovered_video_transcriptions(loc,discovery,discovery_job,'curator-fixture',lease,'{}')->'videos';
 PERFORM studio.studio_attach_youtube_knowledge_intake(loc,discovery,discovery_job,'curator-fixture',lease,videos);
 t:=(videos#>>'{0,transcriptionId}')::uuid; src:=(videos#>>'{0,recordId}')::uuid;
 SELECT job_id INTO STRICT transcription_job FROM studio.studio_video_transcriptions WHERE location_id=loc AND id=t;
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge');
 ASSERT (SELECT payload#>>'{knowledgeIntake,0,watchId}'=watch_id::text FROM studio.studio_jobs WHERE id=transcription_job);
 PERFORM pg_temp.lease_curator_fixture(transcription_job,lease);
 body:=jsonb_build_object('workerId','curator-fixture','jobId',transcription_job,'leaseToken',lease);
 PERFORM studio.studio_video_device_command(token,'substo','video_transcript_chunk',
   body||'{"chunkIndex":0,"segments":[{"start":0,"end":3,"text":"Sell results, not features."}]}');
 PERFORM studio.studio_video_device_command(token,'substo','complete',body||'{"result":{
  "outcome":"transcribed","relevance":{"relevant":true,"score":90,"reason":"Matches approved channel","matches":[]},
  "method":"local-parakeet-tdt-v3-4bit","language":"en","durationSeconds":9,
  "transcript":{"chunks":1,"segments":1},"visual":{"status":"ready","frames":0}}}');
 ASSERT (SELECT transcript_applied FROM studio.studio_video_transcriptions WHERE location_id=loc AND id=t);
 PERFORM studio.studio_attach_youtube_knowledge_intake(loc,discovery,discovery_job,'curator-fixture',lease,videos);
 ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge')=1;
 ASSERT (SELECT payload->>'subjectId'=subject::text AND payload->>'watchId'=watch_id::text AND payload->>'authority'='expert'
  AND payload->>'recordId'=src::text FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge');
END $$;
