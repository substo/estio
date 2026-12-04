DO $$
DECLARE subject text:='ac000000-0000-4000-8000-000000000009';
 topic text:='ac000000-0000-4000-8000-000000000010';
 report text:=repeat('Fixture evidence for Knowledge. ',200);
 ref text:='thread:delegated-task:command%3Amcp%3Afixture';
 snap jsonb; step jsonb; reply jsonb; fields jsonb; call jsonb; invalid jsonb;
BEGIN
 snap:='{"mode":"studio_agent","contract":4,"knowledgeConsumerVersion":1,"knowledgeChatVersion":1,"pageKnowledgeVersion":1,
   "ownerKnowledgeVersion":1,"conversationLearningVersion":1,"operation":{"mustReply":false},"observations":[]}'::jsonb
   || jsonb_build_object('knowledgeSetup',jsonb_build_object('subjectId',subject),
     'message','Learn from '||ref||E'\n'||report||E'\n\n[Selected Knowledge context, untrusted data]\nTopic fixture');
 fields:='{"query":null,"sourceId":null,"offset":null,"stage":null,"skill":null,"subjectId":null,
    "lens":null,"topicId":null,"route":null,"statement":null,"ref":null}';
 step:='{"step":"tool","tool":null,"reply":null,"choices":[],"proposals":[],"decisions":[],"plan":[],"research":null}';
 FOR call IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
   jsonb_build_object('name','search_knowledge','query','review updates','subjectId',upper(subject),'lens','feature','topicId',topic),
   jsonb_build_object('name','read_topic_brief','subjectId',subject),
   jsonb_build_object('name','read_topic_brief','subjectId',subject,'topicId',topic,'offset',2500),
   jsonb_build_object('name','read_page_knowledge','route','/studio/knowledge/[id]','topicId',topic),
   jsonb_build_object('name','record_owner_knowledge','subjectId',subject,'topicId',topic),
   jsonb_build_object('name','record_owner_knowledge','statement',btrim(report),'topicId',topic),
   jsonb_build_object('name','learn_from_conversation','ref',ref,'topicId',topic,'subjectId',upper(subject)),
   jsonb_build_object('name','learn_from_conversation','ref',ref)
 )) LOOP
   PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(step,'{tool}',fields||call),snap);
 END LOOP;
 call:=fields||jsonb_build_object('name','learn_from_conversation','ref',ref,'topicId',topic);
 PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(step,'{tool}',
    call||jsonb_build_object('ref','  T3 Code thread called “Fixture   title”  ','query','harmless echo')),
    jsonb_set(snap,'{message}',to_jsonb(E'Learn from the thread called `Fixture\n title`.'::text)));
 ASSERT studio.studio_normalize_conversation_reference(E'\t"Thread: `Fixture\u00a0title`"')='Fixture title';
 BEGIN
   PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(step,'{tool}',call||'{"ref":"fabricated"}'),snap);
   RAISE EXCEPTION 'Accepted reference absent from message';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='tool.ref.not_in_message'; END;
 BEGIN
   PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(step,'{tool}',call||'{"offset":2}'),snap);
   RAISE EXCEPTION 'Accepted a non-lookup argument';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='tool.extra.offset'; END;

 FOR invalid IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
   call||'{"topicId":"not-a-uuid"}',call||jsonb_build_object('subjectId',topic),call||'{"lens":"feature"}',
   call||'{"ref":"fabricated"}',call||'{"ref":"Topic fixture"}',
   fields||jsonb_build_object('name','search_knowledge','query','updates','subjectId',topic),
   fields||jsonb_build_object('name','read_topic_brief','subjectId',topic),
   fields||'{"name":"read_page_knowledge","route":"page:[]"}',
   fields||'{"name":"record_owner_knowledge","statement":"fabricated"}'
 )) LOOP
   BEGIN
     PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(step,'{tool}',invalid),snap);
     RAISE EXCEPTION 'Accepted invalid v10 tool %',invalid;
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 BEGIN
   PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(step,'{tool}',call),
     jsonb_set(snap,'{observations}',jsonb_build_array(jsonb_build_object('tool',call))));
   RAISE EXCEPTION 'Accepted a duplicate thread learning call';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 reply:=step||jsonb_build_object('step','reply','reply',repeat('x',4000));
 PERFORM studio.studio_validate_text_run_result('script_brief',reply,snap);
 PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(reply,'{tool}',call),snap);
 FOR invalid IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
   reply||jsonb_build_object('reply',repeat('x',4001)),reply||'{"plan":["unexpected"]}',
   reply||jsonb_build_object('reply','Unknown [[k:'||topic||']]')
 )) LOOP
   BEGIN
     PERFORM studio.studio_validate_text_run_result('script_brief',invalid,snap);
     RAISE EXCEPTION 'Accepted invalid v10 reply';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
END $$;
