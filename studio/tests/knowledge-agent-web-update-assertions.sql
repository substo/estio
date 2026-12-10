-- Web connectors on the agent: a watched page and consumer web research. Evidence is an excerpt under the typed Website source
-- (never a Library record); each new item starts one agent run; replays queue nothing; the watch cursor stays the scheduler.
DO $$
DECLARE loc text:='kb-web-sql'; actor text:='kb-web-owner'; token text:=repeat('f4',32);
 fixture jsonb; subject uuid; alerts uuid; wid uuid:=gen_random_uuid(); src uuid; page_text text; ex uuid; job1 uuid; again uuid;
 library_before integer; claim jsonb; body jsonb; response jsonb; part_id uuid; receipt uuid; quote text:='The 2027 release adds a pruning planner that suggests cut dates from the local frost forecast.';
 sources jsonb; n_excerpts integer; host_source uuid;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBWEBUPD');
 subject:=(fixture->>'subject')::uuid; alerts:=(fixture->>'alerts')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeAgentConversationVersion":1}'::jsonb WHERE id=(fixture->>'device')::uuid;
 SELECT count(*) INTO library_before FROM studio.studio_records WHERE location_id=loc;
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours)
 VALUES(loc,wid,subject,'web_page',jsonb_build_object('url','https://news.example.test/orchard'),'official',24);
 SELECT s.id INTO src FROM studio.studio_knowledge_subject_sources s WHERE s.location_id=loc AND s.watch_id=wid AND s.kind='website';
 ASSERT src IS NOT NULL,'A web watch has a typed Website source';
 -- The collector saves the fetched page as one excerpt under that source.
 page_text:='Orchard News'||E'\n\n'||quote||E'\n\n'||'Subscribe to our newsletter for more.';
 ex:=studio.studio_knowledge_save_excerpt(loc,subject,src,page_text,jsonb_build_object('key','https://news.example.test/orchard'),
   jsonb_build_object('_title','Orchard News','_sourceUrl','https://news.example.test/orchard','knowledgeWatch',jsonb_build_object('id',wid,'key','https://news.example.test/orchard','fingerprint',repeat('b',64))),NULL,wid::text);
 job1:=studio.studio_queue_knowledge_intake(loc,'substo',actor,ex,subject,wid,'official');
 ASSERT job1 IS NOT NULL AND studio.studio_queue_knowledge_intake(loc,'substo',actor,ex,subject,wid,'official')=job1,'Replay returns the run';
 ASSERT (SELECT count(*)=1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent' AND payload ? 'update');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind IN ('studio.import_knowledge','studio.knowledge_curate'));
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=library_before,'A fetched page wrote a Library record';
 ASSERT (SELECT cursor->'items'->'https://news.example.test/orchard'->>'fingerprint'=repeat('b',64) FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src);
 -- The agent reads the page and proposes with the watch's authority.
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-web","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=job1::text,claim::text;
 body:=jsonb_build_object('workerId','kb-web','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_thread','input','{}'));
 ASSERT position(quote in response::text)>0;
 part_id:=(SELECT (p->>'partId')::uuid FROM jsonb_array_elements(response->'parts') p WHERE position(quote in p->>'text')>0 LIMIT 1);
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
   'requestKey','planner','operation','insert','targetTopicId',alerts,'text','The 2027 release adds a pruning planner based on the local frost forecast.',
   'reason','The site announces the planner.','evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',quote)))));
 receipt:=(response->>'proposalId')::uuid;
 SELECT jsonb_agg(p->>'partId') INTO response FROM jsonb_array_elements(
   studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_thread','input','{}'))->'parts') p;
 PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','complete_intake','input',jsonb_build_object(
   'processedPartIds',response,'proposalIds',jsonb_build_array(receipt),'skipReason','The rest is a newsletter prompt.')));
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0));
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body)='true';
 ASSERT (SELECT status='proposed' AND authority='official' FROM studio.studio_knowledge_updates WHERE location_id=loc AND id=receipt);
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),receipt,'owner','{}')->>'status'='applied';
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_excerpts x ON x.location_id=e.location_id AND x.id=e.excerpt_id
   WHERE e.location_id=loc AND x.source_id=src AND e.authority='official'),'The citation points to the page excerpt';
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=library_before;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND (coalesce(reasoning,'')||coalesce(proposed_statement,'')) ~* 'owner (said|wrote)|you said|asked by');
 -- A changed page is a new excerpt and a new run; the old one is untouched.
 ex:=studio.studio_knowledge_save_excerpt(loc,subject,src,page_text||E'\n\nCorrection: the planner ships in spring.',jsonb_build_object('key','https://news.example.test/orchard'),
   jsonb_build_object('_title','Orchard News','knowledgeWatch',jsonb_build_object('id',wid,'key','https://news.example.test/orchard','fingerprint',repeat('c',64))),NULL,wid::text);
 again:=studio.studio_queue_knowledge_intake(loc,'substo',actor,ex,subject,wid,'official');
 ASSERT again IS NOT NULL AND again<>job1;
 ASSERT (SELECT cursor->'items'->'https://news.example.test/orchard'->>'fingerprint'=repeat('c',64) FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src);

 -- Consumer web research: excerpts under a typed Website source named for the site, no Library rows.
 sources:=jsonb_build_array(
   jsonb_build_object('url','https://www.frostwatch.example.test/guide?x=1','title','Frost guide','quote','Frost alerts should trigger at 1°C for sensitive blossoms.'),
   jsonb_build_object('url','https://www.frostwatch.example.test/soil','title','Soil guide','quote','Soil pH is best measured in spring.'));
 PERFORM studio.studio_intake_consumer_web_sources(loc,'substo',actor,subject,sources);
 SELECT count(*) INTO n_excerpts FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND meta#>>'{importEvidence,method}'='knowledge_web_research';
 ASSERT n_excerpts=2,n_excerpts;
 SELECT s.id INTO host_source FROM studio.studio_knowledge_subject_sources s WHERE s.location_id=loc AND s.subject_id=subject AND s.kind='website' AND s.name='www.frostwatch.example.test' AND s.watch_id IS NULL;
 ASSERT host_source IS NOT NULL AND (SELECT count(*)=2 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND source_id=host_source),'Quotes sit under the site source';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND payload#>>'{importEvidence,method}'='knowledge_web_research'),'Web research wrote Library records';
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=library_before;
 ASSERT (SELECT count(*)=4 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent' AND payload ? 'update') AND (SELECT count(*)=2 FROM studio.studio_jobs WHERE location_id=loc AND payload->>'authority'='community'),'One run per new item';
 PERFORM studio.studio_intake_consumer_web_sources(loc,'substo',actor,subject,sources);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND meta#>>'{importEvidence,method}'='knowledge_web_research')=2,'Replay stored more evidence';
 ASSERT (SELECT count(*)=4 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent' AND payload ? 'update'),'Replay queued more runs';
 -- Limits and unknown subjects stay as before.
 BEGIN
   PERFORM studio.studio_intake_consumer_web_sources(loc,'substo',actor,subject,jsonb_build_array(jsonb_build_object('url','ftp://x','title','t','quote','q')));
   RAISE EXCEPTION 'Bad URL accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 PERFORM studio.studio_intake_consumer_web_sources(loc,'substo',actor,gen_random_uuid(),sources);
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND meta#>>'{importEvidence,method}'='knowledge_web_research');
 -- Public readers see none of it.
 response:=studio.studio_knowledge_read(loc,subject,'search_knowledge',jsonb_build_object('query','pruning planner frost forecast'),'public');
 ASSERT response::text NOT LIKE '%news.example.test%' AND response::text NOT LIKE '%frostwatch%',response::text;
END $$;
