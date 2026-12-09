-- Subject setup on the single Knowledge agent: setup run, goal and lenses proposal, source suggestions, topic proposals,
-- no person attribution, the nightly excerpt prune and an unchanged public audience.
DO $$
DECLARE loc text:='kb-setup-sql'; actor text:='kb-setup-owner'; token text:=repeat('d5',32);
 fixture jsonb; subject uuid; started jsonb; claim jsonb; body jsonb; response jsonb; part_id uuid; topic_receipt uuid; proposal uuid;
 args jsonb; version bigint; paste jsonb; scratch uuid; removed integer; quote text; suggestions integer;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBSETUPA');
 subject:=(fixture->>'subject')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id=(fixture->>'device')::uuid;
 started:=studio.studio_start_knowledge_setup(loc,'substo',actor,gen_random_uuid(),subject,'Teach growers how to run an orchard.');
 ASSERT started->>'outcome'='queued',started::text;
 -- Replaying the same request returns the same job.
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-setup","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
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
   'input',jsonb_build_object('goal','Teach growers how to run an orchard.','lenses',jsonb_build_array('how_to','problem'),'reason','Growers need practical methods and the problems they meet.')));
 proposal:=(response->>'proposalId')::uuid;
 ASSERT (SELECT status='proposed' FROM studio.studio_knowledge_setup_proposals WHERE location_id=loc AND id=proposal);
 ASSERT (SELECT payload#>>'{subject,goal}' IS DISTINCT FROM 'Teach growers how to run an orchard.' FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject),'Proposal applied before review';
 ASSERT studio.studio_read_knowledge_setup(loc,'substo',actor,subject)->>'id'=proposal::text;
 -- A second proposal replaces the first; only one is ever pending.
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
   'input',jsonb_build_object('goal','Teach growers how to run an orchard well.','lenses',jsonb_build_array('how_to'),'reason','Methods matter most.')));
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
 -- Topics use the existing create_topic proposal, reviewed in Updates.
 SELECT studio.studio_knowledge_agent_topic_version(t) INTO version FROM studio.studio_knowledge_topics t WHERE location_id=loc AND id=subject;
 quote:='Subject setup for "Orchard Guide"';
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
   'requestKey','topic-planting','operation','create_topic','targetTopicId',subject,'baseVersions',jsonb_build_object(subject,version),
   'structure',jsonb_build_object('name','Planting and soil'),'reason','Growers look for planting and soil guidance first.',
   'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',quote)))));
 topic_receipt:=(response->>'proposalId')::uuid;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','complete_intake',
   'input',jsonb_build_object('processedPartIds',jsonb_build_array(part_id),'proposalIds',jsonb_build_array(topic_receipt))));
 ASSERT response->>'proposalCount'='1',response::text;
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0,'reply','I proposed a goal, one topic and two sources.'));
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body)='true';
 ASSERT (SELECT count(*)=1 AND bool_and(action='add' AND status='proposed' AND pilot_change#>>'{input,operation}'='create_topic')
   FROM studio.studio_knowledge_updates WHERE location_id=loc AND id=topic_receipt);
 ASSERT studio.studio_read_knowledge_answer(loc,'substo',actor,(started->>'jobId')::uuid)->>'proposed'='1';
 -- Setup tools are not available once the run is finished or on any other run.
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
     'input',jsonb_build_object('goal','x','lenses',jsonb_build_array('how_to'),'reason','y')));
   RAISE EXCEPTION 'Finished run accepted a setup tool';
 EXCEPTION WHEN OTHERS THEN NULL; END;
 -- Keep applies the goal and lenses; the stored text carries a rationale and no person.
 ASSERT studio.studio_decide_knowledge_setup(loc,'substo',actor,gen_random_uuid(),subject,proposal,'keep')->>'status'='applied';
 ASSERT (SELECT payload#>>'{subject,goal}'='Teach growers how to run an orchard well.' AND payload#>'{subject,lenses}'='["how_to"]'::jsonb
   FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject);
 BEGIN
   PERFORM studio.studio_decide_knowledge_setup(loc,'substo',actor,gen_random_uuid(),subject,proposal,'keep');
   RAISE EXCEPTION 'Decided proposal decided twice';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_setup_proposals WHERE location_id=loc AND (goal||reason) ~* 'owner (said|wrote)|you said');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND why_relevant ~* 'owner (said|wrote)|you said|supplied');
 -- A paste run cannot use the setup tools.
 UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id=(fixture->>'device')::uuid;
 paste:=public.test_knowledge_agent_paste(loc,actor,subject,(fixture->>'alerts')::uuid,'Orchard Guide logs every irrigation event with its duration.');
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim','{"workerId":"kb-setup2","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 body:=jsonb_build_object('workerId','kb-setup2','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_setup',
     'input',jsonb_build_object('goal','x','lenses',jsonb_build_array('how_to'),'reason','y')));
   RAISE EXCEPTION 'A paste run used a setup tool';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 -- The nightly prune removes an unused old excerpt, keeps the open proposal's excerpt, and a second run removes nothing.
 scratch:=studio.studio_knowledge_save_excerpt(loc,subject,studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Scratch'),
   'Scratch note that nothing cites.',jsonb_build_object('pastedAt',clock_timestamp()),'{}',NULL);
 removed:=studio.studio_knowledge_prune_all_excerpts('0 seconds');
 ASSERT removed>=1,removed;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=scratch);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content LIKE 'Subject setup for "Orchard Guide"%');
 ASSERT studio.studio_knowledge_prune_all_excerpts('0 seconds')=0;
 ASSERT studio.studio_knowledge_prune_excerpts(loc,'0 seconds')=0;
 -- The public audience never sees setup material.
 response:=studio.studio_knowledge_read(loc,subject,'list_outline','{}','public');
 ASSERT response::text NOT LIKE '%Teach growers how to run an orchard%' AND response::text NOT LIKE '%Subject setup for%' AND response::text NOT LIKE '%example.com%',response::text;
 response:=studio.studio_knowledge_read(loc,subject,'search_knowledge',jsonb_build_object('query','orchard'),'public');
 ASSERT response::text NOT LIKE '%Subject setup for%',response::text;
END $$;
