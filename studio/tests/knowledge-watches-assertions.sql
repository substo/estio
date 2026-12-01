DO $$
DECLARE loc text:='watch-location'; other text:='watch-other'; owner text:='watch-owner'; app text:='substo';
 subject uuid; other_subject uuid; req uuid:=gen_random_uuid(); watch uuid; input jsonb; result jsonb;
 job_id uuid; intake_id uuid; outline_id uuid; token uuid; origin_token uuid; lease uuid; status jsonb; item text:='https://vendor.example/docs';
 digest text:=repeat('a',64); new_digest text:=repeat('b',64); first_record jsonb; second_record jsonb; patch jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Watch owner',owner);
 PERFORM studio.studio_create_substo_location(other,'Another Location','different-owner');
 PERFORM public.test_member(loc,'watch-member','member');
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Platform','product',ARRAY['change'])->>'topicId')::uuid;
 other_subject:=(studio.studio_create_knowledge_subject(other,app,'different-owner',gen_random_uuid(),'Another','product',ARRAY['change'])->>'topicId')::uuid;
 input:=jsonb_build_object('subjectId',subject,'sourceType','web_page','target',jsonb_build_object('url',item),
   'authority','official','cadenceHours',6);
 ASSERT NOT has_function_privilege('authenticated','studio.studio_claim_due_knowledge_watches(integer)','EXECUTE');
 ASSERT has_function_privilege('service_role','studio.studio_knowledge_watch_command(text,text,text,uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','studio.studio_lock_knowledge_watch(text,uuid,uuid,uuid)','EXECUTE');
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,'watch-member',req,'create',input);
   RAISE EXCEPTION 'Member could create a watch';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input||jsonb_build_object('subjectId',other_subject));
   RAISE EXCEPTION 'Cross-Location subject accepted';
 EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL; END;
 result:=studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input);
 watch:=(result->>'id')::uuid;
 ASSERT result=studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_watches WHERE location_id=loc);
 ASSERT (SELECT enabled AND trust_auto_apply=false AND cadence_hours=6 FROM studio.studio_knowledge_watches WHERE id=watch);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input||'{"cadenceHours":24}');
   RAISE EXCEPTION 'Changed request reused';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 input:=input||jsonb_build_object('id',watch);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(other,app,'different-owner',gen_random_uuid(),'enable',input||'{"enabled":false}');
   RAISE EXCEPTION 'Cross-Location update accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;

 SELECT * INTO STRICT job_id FROM studio.studio_claim_due_knowledge_watches(25);
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=0;
 SELECT (payload->>'token')::uuid INTO STRICT token FROM studio.studio_jobs WHERE id=job_id;
 origin_token:=token;
 lease:=gen_random_uuid();
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE id=job_id;
 ASSERT studio.studio_begin_knowledge_watch(loc,watch,token,lease) IS NOT NULL;
 ASSERT studio.studio_begin_knowledge_watch(other,watch,token,lease) IS NULL;
 ASSERT studio.studio_begin_knowledge_watch(loc,watch,token,gen_random_uuid()) IS NULL;
 patch:=jsonb_build_object('url',item,'description','First edition');
 first_record:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,digest,'Docs',patch,false);
 ASSERT (first_record->>'version')::integer=1;
 ASSERT studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,digest,'Docs',patch,false)=first_record;
 ASSERT studio.studio_save_knowledge_watch_evidence(other,watch,token,lease,item,digest,'Docs',patch,false) IS NULL;
 intake_id:=studio.studio_queue_knowledge_intake(loc,app,owner,(first_record->>'id')::uuid,subject,watch,'official');
 ASSERT (SELECT created_by_clerk_user_id=owner FROM studio.studio_jobs WHERE id=intake_id);
 BEGIN
   PERFORM studio.studio_queue_knowledge_intake(loc,app,'watch-member',(first_record->>'id')::uuid,subject,watch,'official');
   RAISE EXCEPTION 'An unrelated account could use watch authorization';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM pg_temp.lease_curator_fixture(intake_id,lease);
 BEGIN
   PERFORM studio.studio_start_import_knowledge(intake_id,'curator-fixture',lease,'{"candidates":[]}');
   RAISE EXCEPTION 'Extraction used an unordered connection';
 EXCEPTION WHEN SQLSTATE 'P2020' THEN NULL; END;
 INSERT INTO public.settings_documents VALUES('LOCATION',loc,'location.ai','{"aiRouting":{"version":1,"chain":[{"kind":"openai_key"}]}}');
 INSERT INTO public.settings_secrets VALUES('LOCATION',loc,'location.ai','openai_api_key');
 PERFORM studio.studio_set_ai_budget(loc,app,owner,10000);
 result:=studio.studio_start_import_knowledge(intake_id,'curator-fixture',lease,
   '{"requested":{"kind":"openai_key","model":null},"candidates":[{"kind":"openai_key","model":null}]}');
 ASSERT result->>'state'='started',result::text;
 outline_id:=(result->>'outlineId')::uuid;
 ASSERT (SELECT request->>'watchId'=watch::text AND request->>'provider'='location_order'
   FROM studio.studio_knowledge_outlines WHERE id=outline_id);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_extract'
   AND execution_target='hosted' AND route#>>'{actual,kind}'='openai_key');
 ASSERT studio.studio_checkpoint_knowledge_watch(loc,watch,token,lease,item,digest);
 status:=studio.studio_record_knowledge_watch_check(loc,watch,token,lease,digest,NULL);
 ASSERT status='{"accepted":true,"changed":true}'::jsonb;
 ASSERT (SELECT last_fingerprint=digest AND last_checked_at IS NOT NULL AND next_run_at BETWEEN
    clock_timestamp()+interval '5 hours 59 minutes' AND clock_timestamp()+interval '6 hours' FROM studio.studio_knowledge_watches WHERE id=watch);
 ASSERT studio.studio_record_knowledge_watch_check(loc,watch,token,lease,digest,NULL)='{"accepted":false}'::jsonb;

 req:=gen_random_uuid();
 result:=studio.studio_knowledge_watch_command(loc,app,owner,req,'run',input);
 ASSERT result=studio.studio_knowledge_watch_command(loc,app,owner,req,'run',input);
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',input);
 ASSERT (SELECT count(*)=2 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_watch');
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 ASSERT origin_token<>token;
 ASSERT studio.studio_record_knowledge_watch_check(loc,watch,token,lease,digest,NULL)='{"accepted":true,"changed":false}'::jsonb;
 ASSERT (SELECT version=1 FROM studio.studio_records WHERE id=(first_record->>'id')::uuid);
 ASSERT (SELECT count(*)=1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge');

 FOR i IN 1..2 LOOP
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',input);
   SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
   UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes'
    WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
   IF i=1 THEN
     second_record:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,new_digest,'Renamed',
        patch||'{"description":"Second edition"}',false);
     ASSERT second_record->'id'=first_record->'id' AND second_record->>'version'='2';
   END IF;
   ASSERT studio.studio_record_knowledge_watch_check(loc,watch,token,lease,NULL,'Fixture failure')='{"accepted":true,"changed":false}'::jsonb;
   ASSERT (SELECT last_fingerprint=digest AND last_error='Fixture failure' AND next_run_at BETWEEN
      clock_timestamp()+make_interval(mins=>5*i)-interval '1 second' AND clock_timestamp()+make_interval(mins=>5*i)
      FROM studio.studio_knowledge_watches WHERE id=watch);
 END LOOP;

 req:=gen_random_uuid();
 result:=studio.studio_knowledge_watch_command(loc,app,owner,req,'approval',input||'{"trustAutoApply":true}');
 ASSERT result=studio.studio_knowledge_watch_command(loc,app,owner,req,'approval',input||'{"trustAutoApply":true}');
 ASSERT (SELECT trust_auto_apply AND authority='official' AND target#>>'{_watch,actor}'=owner
   FROM studio.studio_knowledge_watches WHERE id=watch);
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'update',input||'{"trustAutoApply":false,"cadenceHours":24}');
 ASSERT (SELECT trust_auto_apply=false AND cadence_hours=24 AND target#>>'{_watch,items,https://vendor.example/docs}'=digest
   FROM studio.studio_knowledge_watches WHERE id=watch);
 SELECT * INTO STRICT job_id FROM studio.studio_claim_due_knowledge_watches(25);
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,leaseUntil}',to_jsonb(clock_timestamp()-interval '1 second')) WHERE id=watch;
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=1;

 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'enable',input||'{"enabled":false}');
 ASSERT (SELECT NOT enabled AND target#>>'{_watch,token}' IS NULL FROM studio.studio_knowledge_watches WHERE id=watch);
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=0;
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',input);
   RAISE EXCEPTION 'Paused watch could run';
 EXCEPTION WHEN SQLSTATE 'KW002' THEN NULL; END;
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'enable',input||'{"enabled":true}');
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=1;
 req:=gen_random_uuid();
 result:=studio.studio_knowledge_watch_command(loc,app,owner,req,'delete',input);
 ASSERT result=studio.studio_knowledge_watch_command(loc,app,owner,req,'delete',input);
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_watches WHERE location_id=loc);
 ASSERT (SELECT version=2 AND title='Docs' AND payload->>'description'='Second edition'
   FROM studio.studio_records WHERE id=(first_record->>'id')::uuid);
END $$;

-- No hosted connection exists. Only the recorded subject authorizer may route to a Mac.
DO $$
DECLARE loc text:='watch-synthesis'; owner text:='watch-synthesis-owner'; teammate text:='watch-synthesis-member';
 subject uuid; source uuid:=gen_random_uuid(); device uuid; job uuid; route jsonb; result jsonb;
 report jsonb:='{"handlers":["studio.text_run"],"textRouteVersion":1,"knowledgeSynthesisVersion":1,
   "codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Watch synthesis',owner);
 PERFORM public.test_member(loc,teammate,'member');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'Platform','product',ARRAY['feature'])->>'topicId')::uuid;
 INSERT INTO public.settings_documents VALUES('LOCATION',loc,'location.ai','{"aiRouting":{"version":1,"chain":[{"kind":"device_codex"}]}}');
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES(loc,source,'reference','Docs','{}');
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES(loc,source,'{}',1,1);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority)
 VALUES(loc,gen_random_uuid(),source,subject,'approved','Exports CSV','{"kind":"claim"}','feature','official');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_due_knowledge_synthesis(loc) d
   WHERE d.topic_id=subject AND d.actor=owner AND d.app='substo');
 ASSERT studio.studio_claim_topic_knowledge_synthesis(loc,subject,NULL,NULL,'{"candidates":[]}')->>'outcome'='route_unavailable';
 device:=pg_temp.pair_route_device(loc,owner,'WATCHSYN',repeat('9e',32),report);
 route:=jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','model','test-summary-model','deviceId',device)));
 BEGIN
   PERFORM studio.studio_claim_topic_knowledge_synthesis(loc,subject,'substo',teammate,route);
   RAISE EXCEPTION 'Synthesis accepted a different account as authorizer';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 result:=studio.studio_claim_topic_knowledge_synthesis(loc,subject,'substo',owner,route);
 ASSERT result->>'outcome'='queued',result::text;
 job:=(result->>'jobId')::uuid;
 ASSERT (SELECT kind='studio.text_run' AND execution_target='device' AND device_id=device
   AND created_by_clerk_user_id=owner AND j.route#>>'{actual,kind}'='device_codex' FROM studio.studio_jobs j WHERE j.id=job);
 ASSERT studio.studio_claim_topic_knowledge_synthesis(loc,subject,'substo',owner,route) IS NULL;
END $$;

DO $$
DECLARE loc text:='watch-youtube'; owner text:='watch-youtube-owner'; channel text:='UCbbbbbbbbbbbbbbbbbbbbbb';
 subject uuid; watch uuid; input jsonb; token uuid; lease uuid:=gen_random_uuid(); job uuid; result jsonb;
 discovery uuid; discovery_job uuid; device uuid; videos jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Watch YouTube',owner);
 device:=pg_temp.pair_video_device(loc,owner,'WATCHYYA',repeat('ab',32));
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'YouTube','product',ARRAY['feature'])->>'topicId')::uuid;
 INSERT INTO studio.platform_google_youtube_connections(app,clerk_user_id,client_id,refresh_cipher,granted_scopes,version)
 VALUES('substo',owner,'client','{"ciphertext":"sealed","iv":"iv","authTag":"tag","keyId":"v1"}',ARRAY['https://www.googleapis.com/auth/youtube.readonly'],gen_random_uuid());
 INSERT INTO studio.studio_youtube_channels(location_id,channel_id,label,approved_by) VALUES(loc,channel,'Approved creator',owner);
 input:=jsonb_build_object('sourceType','youtube_channel','subjectId',subject,'authority','expert','cadenceHours',6,
   'target',jsonb_build_object('channelId',channel));
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',owner,gen_random_uuid(),'create',input)->>'id')::uuid;
 PERFORM studio.studio_knowledge_watch_command(loc,'substo',owner,gen_random_uuid(),'run',input||jsonb_build_object('id',watch));
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 SELECT id INTO STRICT job FROM studio.studio_jobs WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 PERFORM pg_temp.lease_curator_fixture(job,lease);
 result:=studio.studio_knowledge_watch_discovery(loc,watch,token,lease);
 ASSERT result=studio.studio_knowledge_watch_discovery(loc,watch,token,lease);
 discovery_job:=(result->>'id')::uuid;
 SELECT id INTO STRICT discovery FROM studio.studio_youtube_schedule_runs WHERE location_id=loc AND job_id=discovery_job;
 PERFORM pg_temp.lease_curator_fixture(discovery_job,lease);
 PERFORM studio.studio_begin_youtube_discovery(loc,discovery,discovery_job,'curator-fixture',lease);
 PERFORM studio.studio_finish_youtube_discovery(loc,discovery,discovery_job,'curator-fixture',lease,'["watch00001A"]');
 videos:=studio.studio_enqueue_discovered_video_transcriptions(loc,discovery,discovery_job,'curator-fixture',lease,'{}')->'videos';
 PERFORM studio.studio_attach_youtube_knowledge_intake(loc,discovery,discovery_job,'curator-fixture',lease,videos);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.video_transcribe'
   AND payload#>>'{knowledgeIntake,0,watchId}'=watch::text AND payload#>>'{knowledgeIntake,0,actor}'=owner);
 UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL
  WHERE location_id=loc AND kind='studio.video_transcribe';
 UPDATE studio.studio_video_transcriptions SET status='skipped',error_code='relevance_low',completed_at=clock_timestamp()
  WHERE location_id=loc;
 videos:=studio.studio_enqueue_discovered_video_transcriptions(loc,discovery,discovery_job,'curator-fixture',lease,'{}')->'videos';
 ASSERT videos#>>'{0,status}'='skipped_existing';
 ASSERT (SELECT count(*)=1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.video_transcribe');
 PERFORM studio.studio_knowledge_watch_command(loc,'substo',owner,gen_random_uuid(),'enable',
   jsonb_build_object('id',watch,'subjectId',subject,'enabled',false));
 BEGIN
   PERFORM studio.studio_lock_youtube_source(loc,discovery);
   RAISE EXCEPTION 'Paused watch could continue discovery';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

DO $$
DECLARE loc text:='watch-repo'; owner text:='watch-repo-owner'; app text:='substo';
 device uuid; subject uuid; watch uuid; input jsonb; token uuid; watch_job uuid; device_job uuid; result jsonb;
 lease uuid:=gen_random_uuid(); device_token text:=repeat('1e',32);
 repo_report jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Watch repository',owner);
 device:=pg_temp.pair_route_device(loc,owner,'WATCHREP',device_token,repo_report);
 UPDATE studio.studio_devices SET report=repo_report||'{"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,
   "handlers":["studio.knowledge_repository"]}'::jsonb WHERE id=device;
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Repository','product',ARRAY['feature'])->>'topicId')::uuid;
 input:=jsonb_build_object('sourceType','repository_docs','subjectId',subject,'authority','internal','cadenceHours',24,
   'target',jsonb_build_object('repoPath','/local/repo','includeGlobs',jsonb_build_array('README.md')));
 watch:=(studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',input)->>'id')::uuid;
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',input||jsonb_build_object('id',watch));
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 SELECT id INTO STRICT watch_job FROM studio.studio_jobs WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 PERFORM pg_temp.lease_curator_fixture(watch_job,lease);
 result:=studio.studio_knowledge_watch_companion_job(loc,watch,token,lease,NULL,NULL);
 device_job:=(result->>'id')::uuid;
 ASSERT (result->>'device_id')::uuid=device AND result->>'execution_target'='device',result::text;
 result:=studio.studio_knowledge_repository_device_command(device_token,app,'claim',
   '{"workerId":"repo-fixture","limit":1,"leaseSeconds":60,"knowledgeRepositoryReady":true}');
 ASSERT (result->0->>'id')::uuid=device_job AND result#>>'{0,payload,includeGlobs,0}'='README.md',result::text;
 ASSERT studio.studio_knowledge_repository_device_command(device_token,app,'complete',jsonb_build_object(
   'workerId','repo-fixture','jobId',device_job,'leaseToken',result->0->>'lease_token','result',
   '{"repositoryFiles":[{"path":"README.md","text":"Exports CSV"}],"history":"","cursor":null}'::jsonb))='true'::jsonb;
 ASSERT studio.studio_knowledge_watch_companion_job(loc,watch,token,lease,NULL,NULL)->>'status'='succeeded';
END $$;
