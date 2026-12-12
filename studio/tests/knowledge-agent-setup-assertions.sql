-- Subject setup on the single Knowledge agent: setup run, one outline acceptance, source authorization,
-- no person attribution, the nightly excerpt prune and an unchanged public audience.
DO $$
DECLARE loc text:='kb-setup-sql'; actor text:='kb-setup-owner'; token text:=repeat('d5',32);
 fixture jsonb; subject uuid; started jsonb; claim jsonb; body jsonb; response jsonb; part_id uuid; proposal uuid; request uuid:=gen_random_uuid(); decision uuid:=gen_random_uuid(); other_request uuid:=gen_random_uuid();
 args jsonb; paste jsonb; scratch uuid; removed integer; accepted jsonb; existing_topic uuid; suggestion uuid;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Orchard Guide fixture',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard Guide','blank','{}')->>'topicId')::uuid;
 fixture:=jsonb_build_object('device',public.test_knowledge_agent_pair(loc,actor,'KBSETUPA',token));
 UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentVersion":1,"knowledgeAgentProviders":["codex"],
   "deviceAiRouteVersion":1,"handlers":["studio.text_run","studio.knowledge_agent"]}' WHERE id=(fixture->>'device')::uuid;
 INSERT INTO studio.studio_knowledge_agent_locations VALUES (loc);
 ASSERT studio.studio_knowledge_v2_reader_enabled();
 -- Setup starts while the paired Mac is offline. The job waits and cannot run on the host.
 UPDATE studio.studio_devices SET seen_at=statement_timestamp()-interval '10 minutes' WHERE id=(fixture->>'device')::uuid;
 started:=studio.studio_start_knowledge_setup(loc,'substo',actor,request,subject,'Teach growers how to run an orchard.');
 ASSERT started->>'outcome'='queued',started::text;
 ASSERT (SELECT device_id IS NULL AND run_after='infinity' FROM studio.studio_jobs WHERE id=(started->>'jobId')::uuid);
 ASSERT studio.studio_read_knowledge_setup(loc,'substo',actor,subject)->>'status'='queued';
 ASSERT studio.studio_start_knowledge_setup(loc,'substo',actor,request,subject,'Teach growers how to run an orchard.')->>'jobId'=started->>'jobId';
 ASSERT studio.studio_start_knowledge_setup(loc,'substo',actor,other_request,subject,NULL)->>'jobId'=started->>'jobId';
 UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id=(fixture->>'device')::uuid;
 ASSERT studio.studio_priority_device_command(token,'substo','claim','{"workerId":"kb-setup","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')='[]';
 UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentSetupOutlineVersion":1}' WHERE id=(fixture->>'device')::uuid;
 claim:=studio.studio_priority_device_command(token,'substo','claim','{"workerId":"kb-setup","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=started->>'jobId' AND claim#>>'{payload,setup}'='true' AND claim#>>'{payload,answerOnly}'='true',claim::text;
 body:=jsonb_build_object('workerId','kb-setup','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claim#>'{payload,sourceRevisionId}')));
 part_id:=(response->>'partId')::uuid;
 -- The source says what the setup is for and never who asked for it.
 ASSERT response->>'coverage'='complete' AND response->>'text' LIKE 'Subject setup for "Orchard Guide"%' AND response->>'text' LIKE '%Teach growers how to run an orchard.%',response::text;
 ASSERT response->>'text' !~* 'owner (said|wrote)|you said|asked by',response::text;
 -- Goal and lenses: invalid lenses are rejected, a valid proposal waits for the owner.
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
     'input',jsonb_build_object('goal','Teach orchard care','lenses',jsonb_build_array('nonsense'),'reason','Fits the subject.')));
   RAISE EXCEPTION 'Invalid lens accepted';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
   'input',jsonb_build_object('goal','Teach growers how to run an orchard.','lenses',jsonb_build_array('how_to','problem'),'reason','Growers need practical methods and the problems they meet.',
     'outline','[{"name":"Planting"}]'::jsonb)));
 proposal:=(response->>'proposalId')::uuid;
 ASSERT (SELECT status='proposed' FROM studio.studio_knowledge_setup_proposals WHERE location_id=loc AND id=proposal);
 ASSERT (SELECT payload#>>'{subject,goal}' IS DISTINCT FROM 'Teach growers how to run an orchard.' FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject),'Proposal applied before review';
 ASSERT studio.studio_read_knowledge_setup(loc,'substo',actor,subject)->>'status'='running';
 BEGIN
   PERFORM studio.studio_decide_knowledge_setup(loc,'substo',actor,gen_random_uuid(),subject,proposal,'keep');
   RAISE EXCEPTION 'Running setup was accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
     'input','{"goal":"Grow apples","lenses":["how_to"],"reason":"Follows the goal.","outline":[{"name":"Crop care","parentIndex":0}]}'::jsonb));
   RAISE EXCEPTION 'Invalid outline accepted';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 -- A second proposal replaces the first; only one is ever pending.
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
   'input',jsonb_build_object('goal','Teach growers how to run an orchard well.','lenses',jsonb_build_array('how_to'),'reason','Methods matter most.',
     'outline','[{"name":"Planting and soil"},{"name":"Irrigation","parentIndex":0},{"name":"Harvest"}]'::jsonb)));
 ASSERT (SELECT status FROM studio.studio_knowledge_setup_proposals WHERE location_id=loc AND id=proposal)='superseded';
 proposal:=(response->>'proposalId')::uuid;
 -- Sources go through the existing suggestion rows. Nothing becomes a watch until the owner accepts.
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','suggest_sources',
     'input',jsonb_build_object('sources',jsonb_build_array(jsonb_build_object('platform','website','url','file:///etc/passwd','title','x','whyRelevant','y','authority','official')))));
   RAISE EXCEPTION 'Bad URL accepted';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 args:=jsonb_build_object('sources',jsonb_build_array(
   jsonb_build_object('platform','website','url','https://example.com/orchard-guide','title','Orchard guide','whyRelevant','Covers pruning and frost care.','authority','official','sourceType','web_page'),
   jsonb_build_object('platform','youtube','url','https://www.youtube.com/@orchards','title','Orchard channel','whyRelevant','Shows methods in practice.','authority','expert','sourceType','web_page')));
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','suggest_sources','input',args));
 ASSERT (response->>'added')::int=2,response::text;
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND subject_id=subject AND status='new' AND source_type='web_page');
 ASSERT (SELECT source_type IS NULL FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND subject_id=subject AND platform='youtube');
 ASSERT (SELECT count(*)=0 FROM studio.studio_knowledge_watches WHERE location_id=loc AND subject_id=subject AND target->>'url' LIKE 'https://example.com/%');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','suggest_sources','input',args));
 ASSERT (response->>'added')::int=0,response::text;
 ASSERT (SELECT bool_and(decided_by IS NULL) FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND subject_id=subject);
 -- A setup cannot create a separate review card. Only the complete setup becomes ready.
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
     body||'{"tool":"propose_change","input":{"operation":"create_topic"}}');
   RAISE EXCEPTION 'Setup accepted a separate topic proposal';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','complete_intake',
   'input',jsonb_build_object('processedPartIds',jsonb_build_array(part_id),'proposalIds','[]'::jsonb,'skipReason','Subject setup')));
 ASSERT response->>'proposalCount'='0',response::text;
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0,'reply','I proposed a setup and two sources.'));
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body)='true';
 ASSERT studio.studio_read_knowledge_setup(loc,'substo',actor,subject)->>'id'=proposal::text;
 ASSERT (SELECT count(*)=0 FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=(started->>'jobId')::uuid);
 -- A topic created during setup keeps its ID. Nested topics, goal and lenses apply in one decision.
 existing_topic:=(studio.studio_knowledge_tree_command(loc,'substo',actor,gen_random_uuid(),'create_topic',
   jsonb_build_object('id',subject,'name','Harvest'))->>'topicId')::uuid;
 accepted:=studio.studio_decide_knowledge_setup(loc,'substo',actor,decision,subject,proposal,'keep');
 ASSERT accepted->>'status'='applied' AND jsonb_array_length(accepted->'outline')=3,accepted::text;
 ASSERT accepted#>>'{outline,2,id}'=existing_topic::text,accepted::text;
 ASSERT accepted#>>'{outline,1,parentId}'=accepted#>>'{outline,0,id}',accepted::text;
 ASSERT studio.studio_decide_knowledge_setup(loc,'substo',actor,decision,subject,proposal,'keep')=accepted;
 ASSERT studio.studio_decide_knowledge_setup(loc,'substo',actor,gen_random_uuid(),subject,proposal,'keep')=accepted;
 ASSERT (SELECT count(*)=3 FROM studio.studio_knowledge_topics WHERE location_id=loc AND subject_id=subject AND parent_id IS NOT NULL);
 ASSERT (SELECT payload#>>'{subject,goal}'='Teach growers how to run an orchard well.' AND payload#>'{subject,lenses}'='["how_to"]'::jsonb
   FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject);
 ASSERT studio.studio_read_knowledge_setup(loc,'substo',actor,subject) IS NULL;
 ASSERT studio.studio_start_knowledge_setup(loc,'substo',actor,other_request,subject,NULL)->>'jobId'=started->>'jobId';
 ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,'{}')->>'mode'='auto';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_watches WHERE location_id=loc AND subject_id=subject);
 SELECT id INTO suggestion FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND subject_id=subject AND platform='website';
 response:=studio.studio_knowledge_suggestion_command(loc,'substo',actor,gen_random_uuid(),subject,'auto',jsonb_build_object('id',suggestion));
 ASSERT response->>'status'='accepted' AND response->>'watchId' IS NOT NULL,response::text;
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_watches WHERE location_id=loc AND subject_id=subject);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_setup_proposals WHERE location_id=loc AND (goal||reason) ~* 'owner (said|wrote)|you said');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND why_relevant ~* 'owner (said|wrote)|you said|supplied');
 -- A paste run cannot use the setup tools.
 UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id=(fixture->>'device')::uuid;
 paste:=public.test_knowledge_agent_paste(loc,actor,subject,subject,'Orchard Guide logs every irrigation event with its duration.');
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-setup2","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim#>>'{payload,subjectInstructions,goal}'='Teach growers how to run an orchard well.',claim::text;
 ASSERT claim#>'{payload,subjectInstructions,lenses}'='["how_to"]'::jsonb,claim::text;
 ASSERT claim#>'{payload,subjectInstructions,outline}'=accepted->'outline',claim::text;
 body:=jsonb_build_object('workerId','kb-setup2','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
     'input',jsonb_build_object('goal','x','lenses',jsonb_build_array('how_to'),'reason','y')));
   RAISE EXCEPTION 'A paste run used a setup tool';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 -- The nightly prune removes an unused old excerpt and a second run removes nothing.
 scratch:=studio.studio_knowledge_save_excerpt(loc,subject,studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Scratch'),
   'Scratch note that nothing cites.',jsonb_build_object('pastedAt',clock_timestamp()),'{}',NULL);
 removed:=studio.studio_knowledge_prune_all_excerpts('0 seconds');
 ASSERT removed>=1,removed;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=scratch);
 ASSERT studio.studio_knowledge_prune_all_excerpts('0 seconds')=0;
 ASSERT studio.studio_knowledge_prune_excerpts(loc,'0 seconds')=0;
 -- The public audience never sees setup material.
 response:=studio.studio_knowledge_read(loc,subject,'list_outline','{}','public');
 ASSERT response::text NOT LIKE '%Teach growers how to run an orchard%' AND response::text NOT LIKE '%Subject setup for%' AND response::text NOT LIKE '%example.com%',response::text;
 response:=studio.studio_knowledge_read(loc,subject,'search_knowledge',jsonb_build_object('query','orchard'),'public');
 ASSERT response::text NOT LIKE '%Subject setup for%',response::text;
END $$;
