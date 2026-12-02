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
