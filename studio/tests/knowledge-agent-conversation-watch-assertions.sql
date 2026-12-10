-- Plain conversation watches and code change digests read through the agent: the collection asks for the agent reader, the
-- conversation is saved as an excerpt under the Coding threads source, one run starts, and code digests start one run each.
DO $$
DECLARE loc text:='kb-conv-sql'; actor text:='kb-conv-owner'; token text:=repeat('f5',32); repo text:='/fixture/orchard-conv';
 fixture jsonb; subject uuid; alerts uuid; watch uuid; quick uuid; wtoken uuid; qtoken uuid; lease uuid:=gen_random_uuid(); collection jsonb; saved jsonb; queued jsonb;
 convo text:='[T3 Code · abcdef12 · 2026-12-02T10:00:00Z · User]'||E'\n\n'||'Make the frost default 3°C.'||E'\n\n[T3 Code · abcdef12 · 2026-12-02T10:01:00Z · Assistant final]'||E'\n\n'||'The default is now 3°C.';
 w studio.studio_knowledge_watches%rowtype; cwatch uuid:=gen_random_uuid(); csrc uuid; digest text:='Feature: frost alerts. Changed the default threshold constant from 2 to 3.'; ex uuid; job uuid; library_before integer;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBCDXXAB');
 subject:=(fixture->>'subject')::uuid; alerts:=(fixture->>'alerts')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeAgentConversationVersion',1,'knowledgeRepositoryVersion',1,'knowledgeRepositoryReady',true,
   'knowledgeConversationLearningVersion',1,'knowledgeConversationsVersion',1,'knowledgeLocalProjectVersion',1,
   'knowledgeConversationCheckouts',jsonb_build_array(repo,repo||'-quick'),
   'handlers',report->'handlers'||'["studio.knowledge_repository"]'::jsonb) WHERE location_id=loc;
 SELECT count(*) INTO library_before FROM studio.studio_records WHERE location_id=loc;
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',jsonb_build_object(
   'sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',false,
   'target',jsonb_build_object('repoPath',repo,'agents','["t3_code"]'::jsonb,'backfillDays','all')))->>'id')::uuid;
 ASSERT NOT (SELECT target ? '_learning' OR target ? '_conversationBaseline' FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch),'This is a plain watch '||(SELECT target::text FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch);
 SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch;
 PERFORM studio.studio_queue_knowledge_watch(w);
 SELECT (target#>>'{_watch,token}')::uuid INTO wtoken FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='fixture-host',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||wtoken;
 collection:=studio.studio_knowledge_watch_companion_job(loc,watch,wtoken,lease,NULL,NULL);
 ASSERT collection#>>'{payload,conversationAgent}'='true',collection::text;
 UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),result='{"turns":[],"positions":{},"more":false,"redactions":0}' WHERE id=(collection->>'id')::uuid;
 saved:=studio.studio_save_knowledge_watch_evidence(loc,watch,wtoken,lease,'conversation:abcdef12',encode(sha256(convert_to(convo,'UTF8')),'hex'),'T3 Code conversation',
   jsonb_build_object('description',convo,'importEvidence',jsonb_build_object('sourceType','agent_conversations')),false);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x JOIN studio.studio_knowledge_subject_sources s ON s.location_id=x.location_id AND s.id=x.source_id
   WHERE x.location_id=loc AND x.id=(saved->>'id')::uuid AND s.kind='coding_threads' AND s.watch_id=watch),'Conversation evidence is an excerpt under Coding threads';
 queued:=studio.studio_queue_knowledge_thread_agent(loc,watch,wtoken,lease,(collection->>'id')::uuid,(saved->>'id')::uuid);
 ASSERT queued->>'status'='queued' AND queued=studio.studio_queue_knowledge_thread_agent(loc,watch,wtoken,lease,(collection->>'id')::uuid,(saved->>'id')::uuid);
 ASSERT (SELECT payload->>'sourceKind'='watch' AND payload->>'watchId'=watch::text FROM studio.studio_jobs WHERE id=(queued->>'id')::uuid);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind IN ('studio.import_knowledge','studio.knowledge_curate','studio.knowledge_local_project'));
 -- The quick test uses the agent reader too.
 quick:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',jsonb_build_object(
   'sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',false,
   'target',jsonb_build_object('repoPath',repo||'-quick','agents','["t3_code"]'::jsonb,'backfillDays','all')))->>'id')::uuid;
 SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=quick;
 PERFORM studio.studio_queue_knowledge_watch(w);
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,quickTest}','true') WHERE location_id=loc AND id=quick;
 SELECT (target#>>'{_watch,token}')::uuid INTO qtoken FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=quick;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='fixture-host',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||qtoken;
 collection:=studio.studio_knowledge_watch_companion_job(loc,quick,qtoken,lease,NULL,NULL);
 ASSERT collection#>>'{payload,conversationAgent}'='true',collection::text;
 -- A code change digest is one excerpt under the Local project source and starts one run, replayed when unchanged.
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours)
 VALUES(loc,cwatch,subject,'code_changes',jsonb_build_object('repoPath',repo,'ref','main'),'internal',24);
 SELECT s.id INTO csrc FROM studio.studio_knowledge_subject_sources s WHERE s.location_id=loc AND s.watch_id=cwatch AND s.kind='local_project';
 ASSERT csrc IS NOT NULL;
 ex:=studio.studio_knowledge_save_excerpt(loc,subject,csrc,digest,jsonb_build_object('featureKey','frost','commit',repeat('a',40)),
   jsonb_build_object('_title','Frost alerts','knowledgeWatch',jsonb_build_object('id',cwatch,'key','code:frost:'||repeat('a',40),'fingerprint',repeat('e',64))),NULL,cwatch::text);
 job:=studio.studio_queue_knowledge_intake(loc,'substo',actor,ex,subject,cwatch,'internal');
 ASSERT job IS NOT NULL AND job=studio.studio_queue_knowledge_intake(loc,'substo',actor,ex,subject,cwatch,'internal');
 ASSERT (SELECT cursor->'items'->('code:frost:'||repeat('a',40))->>'job'=job::text FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=csrc);
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=library_before,'Connector evidence wrote Library records';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind IN ('studio.import_knowledge','studio.knowledge_curate','studio.knowledge_local_project'));
END $$;
