DO $$
DECLARE loc text:='conv-loc'; owner text:='conv-owner'; app text:='substo'; device uuid; subject uuid; input jsonb; watch uuid;
 rep jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,"knowledgeConversationsVersion":1,"knowledgeConversationCheckouts":["/Users/owner/Projects/Estio"]}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Conversations',owner);
 device:=pg_temp.pair_route_device(loc,owner,'CNVDEVKQ',repeat('2e',32),rep);
 UPDATE studio.studio_devices SET report=rep WHERE id=device;
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Substo','product',ARRAY['feature'])->>'topicId')::uuid;
 input:=jsonb_build_object('sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',false,
   'target',jsonb_build_object('repoPath','/Users/owner/Projects/Estio','agents',jsonb_build_array('claude_code','codex','t3_code'),'backfillDays',7));
 watch:=(studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',input)->>'id')::uuid;
 ASSERT (SELECT source_type='agent_conversations' AND NOT trust_auto_apply FROM studio.studio_knowledge_watches WHERE id=watch);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',
     jsonb_set(input,'{target,repoPath}',to_jsonb('/Users/owner/Projects/Other'::text)));
   RAISE EXCEPTION 'Checkout outside the Mac allowlist accepted';
 EXCEPTION WHEN SQLSTATE 'KW006' THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',
     jsonb_set(input,'{target,repoPath}',to_jsonb('/'||repeat('a',1100))));
   RAISE EXCEPTION 'Overlong checkout path accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;

-- Phase 11: backfill from the first conversation, Quick test, agent triage tables, unmark our business.
DO $$
DECLARE loc text:='conv-loc'; owner text:='conv-owner'; app text:='substo'; subject uuid; watch uuid; input jsonb; prefs jsonb;
BEGIN
 SELECT subject_id,id INTO subject,watch FROM studio.studio_knowledge_watches WHERE location_id=loc LIMIT 1;
 input:=jsonb_build_object('subjectId',subject,'id',watch,'sourceType','agent_conversations','authority','internal','cadenceHours',24,'trustAutoApply',false,
   'target',jsonb_build_object('repoPath','/Users/owner/Projects/Estio','agents',jsonb_build_array('claude_code'),'backfillDays','all'));
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'update',input);
 ASSERT (SELECT target->>'backfillDays'='all' FROM studio.studio_knowledge_watches WHERE id=watch);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'update',jsonb_set(input,'{target,backfillDays}','"forever"'));
   RAISE EXCEPTION 'Invalid backfill accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Quick test: flagged run reads from the epoch with empty positions and does not move the schedule or cursor.
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(jsonb_set(target,'{_watch,frontier}','[{"0123456789abcdef0123456789abcdef":5},{"read":3,"total":9}]'::jsonb),
   '{_watch,leaseUntil}','"2000-01-01T00:00:00Z"') WHERE id=watch;
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'quick_test',jsonb_build_object('subjectId',subject,'id',watch));
 ASSERT (SELECT target#>>'{_watch,quickTest}'='true' AND target#>'{_watch,frontier,1}'->>'read'='3' FROM studio.studio_knowledge_watches WHERE id=watch);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'quick_test',jsonb_build_object('subjectId',subject,'id',watch));
   RAISE EXCEPTION 'Overlapping quick test accepted';
 EXCEPTION WHEN SQLSTATE 'KW007' THEN NULL; END;
 -- Preferences
 prefs:=studio.studio_save_knowledge_triage_preferences(loc,app,owner,gen_random_uuid(),NULL,
   jsonb_build_array(jsonb_build_object('id',gen_random_uuid()::text,'text','Keep concrete tactics about offers')));
 ASSERT (prefs->>'version')::int=1;
 ASSERT jsonb_array_length(studio.studio_get_knowledge_triage_preferences(loc,app,owner,subject)#>'{location,rules}')=1;
 BEGIN
   PERFORM studio.studio_save_knowledge_triage_preferences(loc,app,owner,gen_random_uuid(),NULL,'[{"id":"x","text":"bad"}]');
   RAISE EXCEPTION 'Invalid preference accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Our business: mark, then unmark with a null subject.
 PERFORM studio.studio_set_knowledge_our_business(loc,app,owner,gen_random_uuid(),subject);
 ASSERT (SELECT payload#>>'{subject,is_our_business}'='true' FROM studio.studio_knowledge_topics WHERE id=subject);
 PERFORM studio.studio_set_knowledge_our_business(loc,app,owner,gen_random_uuid(),NULL);
 ASSERT (SELECT payload#>>'{subject,is_our_business}'='false' FROM studio.studio_knowledge_topics WHERE id=subject);
END $$;
