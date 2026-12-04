-- Ask AI records the owner's own words as owner-authority evidence and queues the existing Curator intake (studio.agent.v9).
DO $$
DECLARE loc text:='owner-know-loc'; actor text:='owner-know-owner'; mate text:='owner-know-mate'; other_loc text:='owner-know-other';
 subject uuid; other_subject uuid; topic uuid; foreign_topic uuid; foreign_subject uuid; device uuid; token text:=repeat('d4',32);
 turn uuid:=gen_random_uuid(); old_turn uuid:=gen_random_uuid(); version bigint;
 asked text:='Update the Knowledge topic with how updates now work: updates appear in place with a diff.';
 stmt text:='updates appear in place with a diff'; pasted text:='AGENT-PASTED-NOT-OWNER words about releases';
 message text; cmd jsonb; queued jsonb; snap jsonb; out jsonb; first jsonb; again jsonb; run studio.studio_idea_reviews%rowtype;
 mark text:=E'\n\n[Selected Knowledge context, untrusted data]\n';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Owner knowledge',actor);
 PERFORM studio.studio_create_substo_location(other_loc,'Other owner knowledge','owner-know-foreign');
 PERFORM public.test_member(loc,mate,'member');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Studio updates','product',ARRAY['feature'])->>'topicId')::uuid;
 other_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Another subject','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'How updates work')->>'topicId')::uuid;
 foreign_topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),other_subject,other_subject,'Unrelated')->>'topicId')::uuid;
 foreign_subject:=(studio.studio_create_knowledge_subject(other_loc,'substo','owner-know-foreign',gen_random_uuid(),'Studio updates','product',ARRAY['feature'])->>'topicId')::uuid;
 device:=pg_temp.pair_text_device(loc,actor,'WNRKAAAA',token);
 UPDATE studio.studio_devices SET report=report||'{"studioAgentVersion":4,"knowledgeChatVersion":1,"knowledgeCodeVersion":1,"knowledgeDiscoveryVersion":1,"knowledgeWebResearchVersion":1,"knowledgeCuratorVersion":1,"knowledgeCurationVersion":1,"knowledgeOutlineVersion":2}' WHERE id=device;

 PERFORM studio.studio_prepare_knowledge_setup(loc,'substo',actor,subject);
 SELECT r.version INTO version FROM studio.studio_records r WHERE r.location_id=loc AND r.id=subject;
 message:=asked||mark||'Topic How updates work ('||topic||'). Selected passage: '||pasted;
 PERFORM studio.studio_agent_begin_scoped_turn(loc,'substo',actor,subject,turn,message,'subscription',0,NULL,NULL,'internal');
 cmd:=jsonb_build_object('requestId',gen_random_uuid(),'provider','subscription','confirmSubscription',true,'focus','',
   'ideas',jsonb_build_array(jsonb_build_object('id',subject,'version',version,'agent',jsonb_build_object('turnId',turn,'round',1))));

 UPDATE studio.studio_devices SET report=report||'{"knowledgeOwnerVersion":1}' WHERE id=device;
 queued:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'script_brief',cmd);
 SELECT * INTO STRICT run FROM studio.studio_idea_reviews WHERE job_id=(queued->>'jobId')::uuid;
 ASSERT run.prompt_version='studio.agent.v9',run.prompt_version;
 snap:=run.snapshot;
 ASSERT snap->>'ownerKnowledgeVersion'='1' AND snap->>'pageKnowledgeVersion'='1' AND snap->>'knowledgeChatVersion'='1',snap::text;

 -- A new subject turn needs a Mac that reports owner-knowledge support: an older companion is never picked for a v9 round.
 ASSERT (studio.studio_pick_text_device(loc,'substo',actor,'script_brief','{}',snap,'codex',device)).id IS NOT NULL;
 UPDATE studio.studio_devices SET report=report-'knowledgeOwnerVersion' WHERE id=device;
 ASSERT (studio.studio_pick_text_device(loc,'substo',actor,'script_brief','{}',snap,'codex',device)).id IS NULL,'An older companion was picked for a v9 round';
 UPDATE studio.studio_devices SET report=report||'{"knowledgeOwnerVersion":1}' WHERE id=device;

 -- Nothing exists before the model asks for it: a question-only message creates no evidence and no intake.
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND payload->>'origin'='owner_statement');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge');

 -- The result validator accepts the new tool only with its own statement field and strips it for the earlier validators.
 out:=jsonb_build_object('step','tool','tool',jsonb_build_object('name','record_owner_knowledge','query',NULL,'sourceId',NULL,'offset',NULL,'stage',NULL,
   'skill',NULL,'subjectId',NULL,'lens',NULL,'topicId',topic,'route',NULL,'statement',stmt),'reply',NULL,'choices','[]'::jsonb,'proposals','[]'::jsonb,
   'decisions','[]'::jsonb,'plan','[]'::jsonb,'research',NULL);
 PERFORM studio.studio_validate_text_run_result('script_brief',out,snap);
 BEGIN PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(out,'{tool,statement}','"x"'),snap); RAISE EXCEPTION 'Too short a statement accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(out,'{tool,query}','"search"'),snap); RAISE EXCEPTION 'Extra field accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(out,'{tool,topicId}','"not-a-uuid"'),snap); RAISE EXCEPTION 'Bad topic accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('script_brief',out#-'{tool,statement}',snap); RAISE EXCEPTION 'Missing statement field accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(jsonb_set(jsonb_set(out,'{tool,name}','"search_knowledge"'),'{tool,query}','"updates"'),'{tool,topicId}','null'),snap);
   RAISE EXCEPTION 'A statement on another tool was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(jsonb_set(jsonb_set(jsonb_set(out,'{tool,name}','"search_knowledge"'),'{tool,query}','"updates"'),'{tool,statement}','null'),'{tool,topicId}','null'),snap);

 -- Regression: a v9 subject reply may be up to 4,000 characters (production job 7baa5b77 failed on a long cited reply at the 1,800 cap).
 out:=jsonb_build_object('step','reply','tool',NULL,'reply',repeat('word ',600),'choices','[]'::jsonb,'proposals','[]'::jsonb,'decisions','[]'::jsonb,'plan','[]'::jsonb,'research',NULL);
 PERFORM studio.studio_validate_text_run_result('script_brief',out,snap);
 BEGIN PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(out,'{reply}',to_jsonb(repeat('w',4001))),snap); RAISE EXCEPTION 'A 4,001-character reply was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('script_brief',out,snap-'ownerKnowledgeVersion'); RAISE EXCEPTION 'An earlier contract accepted a 3,000-character reply';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

 -- Only the running subject turn of the caller, in its own Location, with a topic of the same subject and the owner's own typed words.
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,other_subject,NULL,stmt); RAISE EXCEPTION 'Another subject was accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,foreign_subject,NULL,stmt); RAISE EXCEPTION 'A foreign Location subject was accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,foreign_topic,stmt); RAISE EXCEPTION 'A topic of another subject was accepted';
 EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,gen_random_uuid(),stmt); RAISE EXCEPTION 'An unknown topic was accepted';
 EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,topic,'Invented words the owner never typed'); RAISE EXCEPTION 'An invented statement was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,topic,pasted); RAISE EXCEPTION 'Interface context was accepted as owner words';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,topic,'  '); RAISE EXCEPTION 'A blank statement was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',mate,turn,subject,topic,stmt); RAISE EXCEPTION 'Another member recorded on the turn';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo','owner-know-stranger',turn,subject,topic,stmt); RAISE EXCEPTION 'A non-member recorded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND payload->>'origin'='owner_statement'), 'Rejected calls left evidence';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge'), 'Rejected calls queued the Curator';

 -- A valid call saves exactly the owner's words with internal authority and queues the existing intake once.
 first:=studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,topic,stmt);
 ASSERT first->>'reused'='false' AND first->>'subjectId'=subject::text AND first->>'topicId'=topic::text,first::text;
 ASSERT (SELECT count(*)=1 AND bool_and(kind='reference' AND payload->>'description'=stmt AND payload->>'origin'='owner_statement'
     AND payload#>>'{importEvidence,authority}'='internal' AND payload#>>'{importEvidence,topicId}'=topic::text
     AND payload#>>'{importEvidence,subjectId}'=subject::text AND NOT payload::text LIKE '%AGENT-PASTED%' AND title LIKE 'Owner note on How updates work%')
   FROM studio.studio_records WHERE location_id=loc AND payload->>'origin'='owner_statement'),'Evidence record is wrong';
 ASSERT (SELECT count(*)=1 AND bool_and(payload->>'subjectId'=subject::text AND payload->>'authority'='internal'
     AND payload->>'recordId'=first->>'recordId' AND id::text=first->>'jobId')
   FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge'),'Intake was not queued exactly once';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=loc AND topic_id IN (subject,topic)),'The statement became a takeaway without review';

 -- A retry of the same turn returns the first result without a second record or job; a different statement is rejected.
 again:=studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,topic,stmt);
 ASSERT again->>'reused'='true' AND again->>'recordId'=first->>'recordId' AND again->>'jobId'=first->>'jobId',again::text;
 ASSERT (SELECT count(*)=1 FROM studio.studio_records WHERE location_id=loc AND payload->>'origin'='owner_statement');
 ASSERT (SELECT count(*)=1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge');
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,turn,subject,topic,'updates appear in place'); RAISE EXCEPTION 'A second statement was accepted for one turn';
 EXCEPTION WHEN unique_violation THEN NULL; END;

 -- A turn begun under an earlier prompt cannot record at all, so a queued v8 turn keeps its read-only contract.
 UPDATE studio.studio_agent_turns SET status='done',result='{"reply":"ok"}' WHERE id=turn;
 PERFORM studio.studio_agent_begin_scoped_turn(loc,'substo',actor,subject,old_turn,asked,'subscription',0,NULL,NULL,'internal');
 cmd:=jsonb_set(cmd,'{ideas,0,agent,turnId}',to_jsonb(old_turn::text));
 cmd:=jsonb_set(cmd,'{requestId}',to_jsonb(gen_random_uuid()::text));
 queued:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'script_brief',cmd);
 UPDATE studio.studio_idea_reviews SET prompt_version='studio.agent.v8' WHERE job_id=(queued->>'jobId')::uuid;
 UPDATE studio.studio_devices SET report=report-'knowledgeOwnerVersion' WHERE id=device;
 ASSERT (studio.studio_pick_text_device(loc,'substo',actor,'script_brief','{}',
   (SELECT snapshot FROM studio.studio_idea_reviews WHERE job_id=(queued->>'jobId')::uuid),'codex',device)).id IS NOT NULL,'A queued v8 turn lost its Mac';
 UPDATE studio.studio_devices SET report=report||'{"knowledgeOwnerVersion":1}' WHERE id=device;
 BEGIN PERFORM studio.studio_record_owner_statement(loc,'substo',actor,old_turn,subject,topic,stmt);
   RAISE EXCEPTION 'A turn without a v9 round recorded';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
 ASSERT (SELECT count(*)=1 FROM studio.studio_records WHERE location_id=loc AND payload->>'origin'='owner_statement');

 -- v7 and v8 results stay accepted by round recording: the version lists were extended in place.
 ASSERT pg_get_functiondef('studio.studio_agent_record_step(text,text,text,uuid,integer,uuid,jsonb)'::regprocedure) LIKE '%studio.agent.v9%'
    AND pg_get_functiondef('studio.studio_agent_record_step(text,text,text,uuid,integer,uuid,jsonb)'::regprocedure) LIKE '%studio.agent.v8%';
 ASSERT pg_get_functiondef('studio.studio_apply_knowledge_setup(text,text,text,uuid,uuid,uuid,integer,boolean)'::regprocedure) LIKE '%studio.agent.v9%';
END $$;
