-- Learn a project overview on the single Knowledge agent: start, project map cursor and incremental reruns, code evidence as
-- excerpts under the typed Local project source (never Library records), no person attribution, and an unchanged public audience.
DO $$
DECLARE loc text:='kb-learn-sql'; actor text:='kb-learn-owner'; token text:=repeat('c6',32);
 fixture jsonb; subject uuid; alerts uuid; started jsonb; again jsonb; claim jsonb; body jsonb; response jsonb; part_id uuid; insert_receipt uuid; topic_receipt uuid;
 version bigint; records_before integer; src uuid; update_id uuid; paste jsonb; quote text:='export default function AlertsPage() {';
 code jsonb; fp text:='0123456789abcdef';
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBCDXYAA');
 subject:=(fixture->>'subject')::uuid; alerts:=(fixture->>'alerts')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id=(fixture->>'device')::uuid;
 SELECT count(*) INTO records_before FROM studio.studio_records WHERE location_id=loc;
 -- A project name is a folder name, never a path.
 BEGIN
   PERFORM studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,'../etc');
   RAISE EXCEPTION 'Path accepted as a project name';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 started:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,'orchard-app');
 ASSERT started->>'outcome'='queued' AND started->>'learn'='true',started::text;
 -- The typed Local project source exists, named for the folder, with no cursor yet.
 SELECT id INTO src FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND subject_id=subject AND kind='local_project' AND name='orchard-app';
 ASSERT src IS NOT NULL AND (SELECT cursor IS NULL FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src);
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-learn","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=started->>'jobId' AND claim#>>'{payload,learn}'='true' AND claim#>>'{payload,projectName}'='orchard-app' AND claim#>>'{payload,answerOnly}'='true',claim::text;
 body:=jsonb_build_object('workerId','kb-learn','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claim#>'{payload,sourceRevisionId}')));
 part_id:=(response->>'partId')::uuid;
 ASSERT response->>'text' LIKE 'Learn the project overview of "orchard-app"%' AND response->>'text' !~* 'owner (said|wrote)|you said|asked by',response::text;
 -- The map starts with nothing learned.
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_project_map','input','{}'));
 ASSERT response->>'projectName'='orchard-app' AND response->'savedAreas'='{}'::jsonb,response::text;
 -- Code citations: a path, a span and a quote. Escapes, secrets and unusual quotes are refused.
 SELECT studio.studio_knowledge_agent_topic_version(t) INTO version FROM studio.studio_knowledge_topics t WHERE location_id=loc AND id=subject;
 FOR code IN SELECT * FROM jsonb_array_elements(jsonb_build_array(
   jsonb_build_object('codePath','../secrets/app.ts','from',1,'to',5,'quote',quote),
   jsonb_build_object('codePath','config/.env.production','from',1,'to',5,'quote',quote),
   jsonb_build_object('codePath','/etc/passwd','from',1,'to',5,'quote',quote),
   jsonb_build_object('codePath','app/alerts/page.tsx','from',1,'to',400,'quote',quote),
   jsonb_build_object('codePath','app/alerts/page.tsx','from',1,'to',5,'quote','const apiKey = "abcdefgh12345678"'),
   jsonb_build_object('codePath','app/alerts/page.tsx','from',1,'to',5,'quote',' '))) LOOP
   BEGIN
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
       'requestKey','bad-'||md5(code::text),'operation','insert','targetTopicId',alerts,'text','Alerts page shows thresholds.','reason','Seen in the page code.',
       'evidenceRefs',jsonb_build_array(code))));
     RAISE EXCEPTION 'Bad code citation accepted: %',code;
   EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
 END LOOP;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND source_id=src),'A refused citation saved an excerpt';
 -- A good citation stages an insert and a new topic; the quote is saved under the Local project source.
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
   'requestKey','alerts-page','operation','insert','targetTopicId',alerts,'text','The Alerts page lists every sensor with its last reading.',
   'reason','The Alerts page renders the sensor list.',
   'evidenceRefs',jsonb_build_array(jsonb_build_object('codePath','app/alerts/page.tsx','from',3,'to',9,'quote',quote)))));
 ASSERT response->>'proposalId' IS NOT NULL,response::text;
 insert_receipt:=(response->>'proposalId')::uuid;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
   'requestKey','topic-soil','operation','create_topic','targetTopicId',subject,'baseVersions',jsonb_build_object(subject,version),
   'structure',jsonb_build_object('name','Soil tests page'),'reason','The app has a soil tests route.',
   'evidenceRefs',jsonb_build_array(jsonb_build_object('codePath','app/soil/page.tsx','from',1,'to',4,'quote','export default function SoilPage() {')))));
 topic_receipt:=(response->>'proposalId')::uuid;
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND source_id=src),'Excerpts are stored under the Local project source';
 ASSERT (SELECT bool_and(position->>'path' IS NOT NULL AND (position->>'line_start')::int>=1 AND meta->>'origin'='knowledge_agent_code')
   FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND source_id=src);
 -- Re-staging the same citation stores one excerpt.
 PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
   'requestKey','alerts-page-2','operation','corroborate','targetTopicId',alerts,'targetIds',jsonb_build_array(fixture->>'takeaway'),
   'baseVersions',jsonb_build_object(fixture->>'takeaway',(SELECT i.version FROM studio.studio_knowledge_insights i WHERE i.location_id=loc AND i.id=(fixture->>'takeaway')::uuid)),
   'reason','The page code agrees.','evidenceRefs',jsonb_build_array(jsonb_build_object('codePath','app/alerts/page.tsx','from',3,'to',9,'quote',quote)))));
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND source_id=src),'Same quote stored twice';
 -- Progress: bad input is refused; good input is saved as a cursor on the source and merged by later calls.
 FOR code IN SELECT * FROM jsonb_array_elements(jsonb_build_array('{"areas":{}}'::jsonb,'{"areas":{"app/alerts":"XYZ"}}'::jsonb,'{"areas":{"../x":"0123456789abcdef"}}'::jsonb,
   '{"areas":{"a":"0123456789abcdef"},"commit":"not-a-sha"}'::jsonb)) LOOP
   BEGIN
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','save_project_progress','input',code));
     RAISE EXCEPTION 'Bad progress accepted: %',code;
   EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','save_project_progress',
   'input',jsonb_build_object('areas',jsonb_build_object('app/alerts',fp),'commit','abcdef1')));
 ASSERT response->>'saved'='1',response::text;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','save_project_progress',
   'input',jsonb_build_object('areas',jsonb_build_object('app/soil',repeat('a',16)))));
 ASSERT (SELECT cursor->'areas'->'app/alerts'->>'fingerprint'=fp AND cursor->'areas'->'app/soil'->>'fingerprint'=repeat('a',16) AND cursor->>'commit'='abcdef1'
   FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src),'Progress merges into the source cursor';
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_project_map','input','{}'));
 ASSERT response#>>'{savedAreas,app/alerts,fingerprint}'=fp AND response->>'savedCommit'='abcdef1',response::text;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part_id),
     'proposalIds',jsonb_build_array(insert_receipt,topic_receipt),'skipReason','The request only names the project.')));
 ASSERT response->>'proposalCount'='2',response::text;
 -- Finished runs refuse the project tools.
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','save_project_progress','input',jsonb_build_object('areas',jsonb_build_object('x',fp))));
   RAISE EXCEPTION 'Finished run saved progress';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0,'reply','I proposed two changes for one area.'));
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body)='true';
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=(started->>'jobId')::uuid AND status='proposed');
 -- Library stays clean: no record was created for the run, and no Library citation exists.
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=records_before,'Learning wrote Library records';
 -- The owner keeps the insert; its evidence cites the excerpt under the Local project source.
 SELECT id INTO update_id FROM studio.studio_knowledge_updates WHERE location_id=loc AND id=insert_receipt;
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),update_id,'owner','{}')->>'status'='applied';
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_excerpts x ON x.location_id=e.location_id AND x.id=e.excerpt_id
   WHERE e.location_id=loc AND x.source_id=src AND x.content=quote),'Applied takeaway cites the code excerpt';
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=records_before,'Applying wrote Library records';
 -- No person attribution anywhere in what the run stored.
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=(started->>'jobId')::uuid
   AND (coalesce(reasoning,'')||coalesce(proposed_statement,'')) ~* 'owner (said|wrote)|you said|asked by');
 -- A rerun sees the saved cursor, so only changed areas need reading.
 UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id=(fixture->>'device')::uuid;
 again:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,'orchard-app');
 ASSERT again->>'outcome'='queued' AND again->>'jobId'<>started->>'jobId';
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-learn2","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 body:=jsonb_build_object('workerId','kb-learn2','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_project_map','input','{}'));
 ASSERT response#>>'{savedAreas,app/alerts,fingerprint}'=fp AND response#>>'{savedAreas,app/soil,fingerprint}'=repeat('a',16),response::text;
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND subject_id=subject AND kind='local_project'),'One Local project source per folder';
 -- Project tools and code citations are not available to any other run.
 -- Stop the rerun so the device can take the next job.
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','fail',body||jsonb_build_object('failure',jsonb_build_object('code','test_stop','message','Stopped.','retryable',false)))->>0 IN ('failed','retry_scheduled');
 UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id=(fixture->>'device')::uuid;
 paste:=public.test_knowledge_agent_paste(loc,actor,subject,alerts,'Orchard Guide logs every irrigation event with its duration.');
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-learn3","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=paste->>'jobId',claim::text;
 body:=jsonb_build_object('workerId','kb-learn3','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','save_project_progress','input',jsonb_build_object('areas',jsonb_build_object('x',fp))));
   RAISE EXCEPTION 'A paste run saved project progress';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_project_map','input','{}'));
   RAISE EXCEPTION 'A paste run read the project map';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
     'requestKey','code-in-paste','operation','insert','targetTopicId',alerts,'text','Irrigation events are logged.','reason','Seen.',
     'evidenceRefs',jsonb_build_array(jsonb_build_object('codePath','app/alerts/page.tsx','from',3,'to',9,'quote',quote)))));
   RAISE EXCEPTION 'A paste run cited code';
 EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
 -- The public audience never sees learning material.
 response:=studio.studio_knowledge_read(loc,subject,'list_outline','{}','public');
 ASSERT response::text NOT LIKE '%AlertsPage%' AND response::text NOT LIKE '%orchard-app%' AND response::text NOT LIKE '%Project overview request%',response::text;
 response:=studio.studio_knowledge_read(loc,subject,'search_knowledge',jsonb_build_object('query','AlertsPage'),'public');
 ASSERT response::text NOT LIKE '%AlertsPage%',response::text;
END $$;
