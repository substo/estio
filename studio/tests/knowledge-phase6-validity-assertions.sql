BEGIN;
\ir knowledge-phase6-paste-fixture.sql
\ir knowledge-phase4-source-fixture.sql
\ir knowledge-phase6-effective-consumers-fixture.sql
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.ask_tool(token text,lease jsonb,tool text,input jsonb) RETURNS jsonb
LANGUAGE sql AS $$
 SELECT studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',
   lease||jsonb_build_object('tool',tool,'input',input))
$$;

DO $$
DECLARE
 loc text:='phase6-validity'; actor text:='phase6-validity-owner'; token text:=repeat('91',32);
 mac uuid; subject uuid; topic uuid; price uuid; decision uuid; seasonal uuid; correction_receipt uuid; rev_request uuid:=gen_random_uuid();
 step jsonb; spec jsonb; draft jsonb; price_freshness jsonb; old_freshness jsonb; decision_freshness jsonb;
 passage text; corrected text:='From 2025-03-01, I set the orchard permit price at twelve credits for Standard.';
 original text:='From 2025-01-01, a Standard orchard permit costs six credits.';
 watch uuid; watch_token uuid; watch_lease uuid; last_check timestamptz; article uuid; article_job uuid; watched_fact uuid; watched_freshness jsonb;
 article_text text:='The orchard office accepts applications on Mondays.';
 ask_capabilities jsonb:='{"workerId":"phase6-ask","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeAgentBudgetVersion":1,
    "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}';
 question uuid:=gen_random_uuid(); job uuid; claim jsonb; lease jsonb; answer jsonb; prior jsonb; current_fact jsonb;
 completion jsonb; read jsonb; caller_threshold text;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Orchard validity fixture',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard validity','product',ARRAY['feature'])->>'topicId')::uuid;
 INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
 mac:=public.test_knowledge_agent_pair(loc,actor,'KBVRDXAK',token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
   '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,"knowledgeAgentBudgetVersion":1,
     "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1,
     "knowledgeAgentAnswerVersion":2,"knowledgeAgentConversationVersion":1,"knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"]}'
 WHERE id=mac;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Permits')->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
 PERFORM pg_temp.stage(loc,actor,token,subject,topic,original,jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
  jsonb_build_object('key','price','op','add','quote',original,'text',original,'base','{}'::jsonb,
    'extra','{"claimScope":"Standard","effectiveDate":"2025-01-01","refreshClass":"volatile"}'::jsonb))));
 SELECT id,freshness INTO STRICT price,price_freshness FROM studio.studio_knowledge_statement_heads
 WHERE location_id=loc AND topic_id=topic;
 ASSERT price_freshness->>'effectiveFrom'='2025-01-01' AND price_freshness->>'state'='fresh';

 -- With no full-text match, the typo needs the helper's threshold. The caller's
 -- stricter threshold must still be in effect when the helper returns.
 caller_threshold:=current_setting('pg_trgm.similarity_threshold');
 PERFORM set_config('pg_trgm.similarity_threshold','1',true);
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_lexical_candidates(
   loc,subject,replace(original,'orchard','orchrad'),NULL,false) d WHERE d.id=price);
 ASSERT current_setting('pg_trgm.similarity_threshold')::real=1;
 PERFORM set_config('pg_trgm.similarity_threshold',caller_threshold,true);

 passage:='In 2024, a Standard orchard permit cost five credits.';
 PERFORM pg_temp.stage(loc,actor,token,subject,topic,passage,jsonb_build_object('reads',jsonb_build_array(price),'changes',jsonb_build_array(
  jsonb_build_object('key','seasonal','op','add','quote',passage,'text',passage,'base',jsonb_build_object(price,1),
    'extra','{"claimScope":"Standard","effectiveDate":"2024-01-01","effectiveUntil":"2025-01-01","refreshClass":"stable"}'::jsonb))));
 SELECT id INTO STRICT seasonal FROM studio.studio_knowledge_statement_heads WHERE location_id=loc AND statement=passage;
 ASSERT (SELECT freshness->>'state'='expired' FROM studio.studio_knowledge_statement_heads WHERE (location_id,id)=(loc,seasonal));

 passage:='The Community edition has an elected orchard permit committee.';
 PERFORM pg_temp.stage(loc,actor,token,subject,topic,passage,jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
  jsonb_build_object('key','committee','op','add','quote',passage,'text',passage,'base','{}'::jsonb,
    'extra','{"claimScope":"Community","refreshClass":"stable"}'::jsonb))));
 SELECT id,freshness INTO STRICT decision,decision_freshness FROM studio.studio_knowledge_statement_heads
 WHERE location_id=loc AND statement=passage;
 ASSERT (decision_freshness->>'refreshAfter')::timestamptz-(decision_freshness->>'confirmedAt')::timestamptz=interval '180 days',decision_freshness::text;
 ASSERT (price_freshness->>'refreshAfter')::timestamptz-(price_freshness->>'confirmedAt')::timestamptz=interval '7 days',price_freshness::text;

 draft:=jsonb_build_object('subjectId',subject,'sourceType','web_page','authority','official','cadenceHours',24,
   'target','{"url":"https://example.test/orchard-permits"}'::jsonb);
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',draft)->>'id')::uuid;
 FOR n IN 1..2 LOOP
   PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',draft||jsonb_build_object('id',watch));
   SELECT (target#>>'{_watch,token}')::uuid INTO STRICT watch_token FROM studio.studio_knowledge_watches WHERE id=watch;
   watch_lease:=gen_random_uuid();
   UPDATE studio.studio_jobs SET status='running',lease_owner='phase6-watch',lease_token=watch_lease,
     lease_expires_at=clock_timestamp()+interval '60 seconds'
   WHERE location_id=loc AND idempotency_key='knowledge-watch:'||watch_token RETURNING id INTO STRICT job;
   IF n=1 THEN
     article:=(studio.studio_save_knowledge_watch_evidence(loc,watch,watch_token,watch_lease,'https://example.test/orchard-permits',
       repeat('a',64),'Orchard application hours',jsonb_build_object('description',article_text),false)->>'id')::uuid;
     article_job:=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,watch_lease,article);
     claim:=studio.studio_priority_device_command(token,'substo','claim',ask_capabilities)->0;
     ASSERT claim->>'id'=article_job::text,coalesce(claim::text,'No source intake lease');
     lease:=jsonb_build_object('workerId','phase6-ask','jobId',article_job,'leaseToken',claim->'lease_token',
       'capability',claim#>'{payload,capability}');
     ASSERT pg_temp.phase4_complete(token,pg_temp.phase4_stage(token,lease,topic,article_text,article_text));
     SELECT id,freshness INTO STRICT watched_fact,watched_freshness FROM studio.studio_knowledge_statement_heads
     WHERE location_id=loc AND statement=article_text;
   END IF;
   ASSERT studio.studio_record_knowledge_watch_check(loc,watch,watch_token,watch_lease,repeat('a',64),NULL)->>'accepted'='true';
   PERFORM studio.studio_complete_job(job,'phase6-watch',watch_lease,'{}');
   ASSERT (SELECT last_checked_at IS NOT NULL AND (n=1 OR last_checked_at>last_check)
     FROM studio.studio_knowledge_watches WHERE id=watch);
   SELECT last_checked_at INTO STRICT last_check FROM studio.studio_knowledge_watches WHERE id=watch;
 END LOOP;
 ASSERT (SELECT h.freshness=watched_freshness FROM studio.studio_knowledge_statement_heads h WHERE (location_id,id)=(loc,watched_fact));
 ASSERT (SELECT h.freshness=price_freshness FROM studio.studio_knowledge_statement_heads h WHERE (location_id,id)=(loc,price));
 ASSERT (SELECT h.freshness=decision_freshness FROM studio.studio_knowledge_statement_heads h WHERE (location_id,id)=(loc,decision));
 ASSERT (SELECT array_agg(statement_id)=ARRAY[price] FROM studio.studio_knowledge_due_facts(
   loc,'substo',actor,subject,(price_freshness->>'confirmedAt')::timestamptz+interval '8 days'));

 passage:='The Standard permit price is confirmed at six credits.';
 PERFORM pg_temp.stage(loc,actor,token,subject,topic,passage,jsonb_build_object('reads',jsonb_build_array(price),'changes',jsonb_build_array(
  jsonb_build_object('key','confirm-price','op','confirm','quote',passage,'targets',jsonb_build_array(price),'base',jsonb_build_object(price,1)))));
 SELECT h.freshness INTO STRICT old_freshness FROM studio.studio_knowledge_statement_heads h WHERE (location_id,id)=(loc,price);
 ASSERT (old_freshness->>'confirmedAt')::timestamptz>(price_freshness->>'confirmedAt')::timestamptz;
 ASSERT old_freshness->>'effectiveFrom'='2025-01-01';
 BEGIN
   PERFORM pg_temp.stage(loc,actor,token,subject,topic,passage,jsonb_build_object('reads',jsonb_build_array(price),'changes',jsonb_build_array(
     jsonb_build_object('key','repeat-price','op','confirm','quote',passage,'targets',jsonb_build_array(price),'base',jsonb_build_object(price,2)))));
   RAISE EXCEPTION 'The same quote confirmed the fact a second time';
 EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL;
 END;
 ASSERT (SELECT h.freshness=decision_freshness FROM studio.studio_knowledge_statement_heads h WHERE (location_id,id)=(loc,decision));
 ASSERT (SELECT last_checked_at=last_check FROM studio.studio_knowledge_watches WHERE id=watch);

 spec:=jsonb_build_object('key','owner-correction','op','revise','quote',corrected,'text',corrected,
   'targets',jsonb_build_array(price),'base',jsonb_build_object(price,2),
   'extra','{"ownerCorrection":true,"claimScope":"Standard","effectiveDate":"2025-03-01"}'::jsonb);
 BEGIN
   PERFORM pg_temp.stage(loc,actor,token,subject,topic,corrected,jsonb_build_object('reads',jsonb_build_array(price),
      'changes',jsonb_build_array(jsonb_set(spec,'{extra,claimScope}','"Community"'))));
   RAISE EXCEPTION 'Revision overwrote a different scope';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL;
 END;
 BEGIN
   PERFORM pg_temp.stage(loc,actor,token,subject,topic,corrected,jsonb_build_object('reads',jsonb_build_array(price),
      'changes',jsonb_build_array(jsonb_set(spec,'{quote}','"An unsupported invented passage."'))));
   RAISE EXCEPTION 'Unsupported quotation was accepted';
 EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL;
 END;
 step:=pg_temp.stage(loc,actor,token,subject,topic,corrected,jsonb_build_object('reads',jsonb_build_array(price),'changes',jsonb_build_array(spec)));
 correction_receipt:=pg_temp.receipt(loc,step,'owner-correction');
 ASSERT (SELECT status='applied' AND mode='auto' FROM studio.studio_knowledge_changes WHERE (location_id,idempotency_key)=(loc,correction_receipt::text));
 ASSERT (SELECT valid_from='2025-03-01 00:00+00' AND version=3 FROM studio.studio_knowledge_statement_heads WHERE (location_id,id)=(loc,price));

 read:=studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"orchard permit","asOf":"2024-12-31"}');
 ASSERT jsonb_array_length(read->'items')=1 AND read#>>'{items,0,id}'=seasonal::text,read::text;
 read:=studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',price,'revision',2));
 ASSERT read->>'text'=original AND read#>>'{qualifiers,freshness,effectiveFrom}'='2025-01-01',read::text;
 ASSERT studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"orchard permit","asOf":"2025-02-28"}')
   ->'items' @> jsonb_build_array(jsonb_build_object('id',price,'revision',2));
 ASSERT studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"orchard permit","asOf":"2025-03-01"}')
   ->'items' @> jsonb_build_array(jsonb_build_object('id',price,'revision',3));

 job:=(studio.studio_ask_knowledge(loc,'substo',actor,question,subject,NULL,
   'What did the Standard orchard permit cost on 2025-02-28, and what does it cost now?','subject',NULL,2)->>'jobId')::uuid;
 claim:=studio.studio_priority_device_command(token,'substo','claim',ask_capabilities)->0;
 ASSERT claim->>'id'=job::text,coalesce(claim::text,'No Ask AI lease');
 lease:=jsonb_build_object('workerId','phase6-ask','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 ASSERT pg_temp.ask_tool(token,lease,'search_knowledge','{"query":"orchard permit","asOf":"2025-02-28"}')->'items'
   @> jsonb_build_array(jsonb_build_object('id',price,'revision',2,'asOf','2025-02-28'));
 prior:=pg_temp.ask_tool(token,lease,'read_section',jsonb_build_object('id',price,'revision',2,'asOf','2025-02-28'))#>'{claims,0}';
 current_fact:=pg_temp.ask_tool(token,lease,'read_section',jsonb_build_object('id',price))#>'{claims,0}';
 ASSERT prior->>'revision'='2' AND prior->>'asOf'='2025-02-28';
 ASSERT current_fact->>'text'=corrected AND current_fact->>'revision'='3' AND NOT current_fact ? 'asOf';
 completion:=jsonb_build_object('capability',lease->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0);
 BEGIN
   PERFORM studio.studio_priority_device_command(token,'substo','complete',lease||jsonb_build_object('result',completion||
     jsonb_build_object('answer',jsonb_build_object('outcome','known','claims',jsonb_build_array(prior-'asOf')))));
   RAISE EXCEPTION 'Historical evidence was accepted as current';
 EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL;
 END;
 completion:=lease||jsonb_build_object('result',completion||
   jsonb_build_object('answer',jsonb_build_object('outcome','known','claims',jsonb_build_array(prior,current_fact))));
 ASSERT studio.studio_priority_device_command(token,'substo','complete',completion)='true';
 ASSERT studio.studio_priority_device_command(token,'substo','complete',completion)='true';
 answer:=studio.studio_read_knowledge_answer(loc,'substo',actor,job);
 ASSERT answer->'claims'=jsonb_build_array(prior,current_fact),answer::text;

 ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,rev_request,correction_receipt)->>'outcome'='undone';
 ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,rev_request,correction_receipt)->>'replayed'='true';
 ASSERT (SELECT version=4 AND h.freshness=old_freshness AND valid_from='2025-01-01 00:00+00'
   FROM studio.studio_knowledge_statement_heads h WHERE (location_id,id)=(loc,price));
 ASSERT studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',price,'asOf','2025-03-02'))->>'text'=original;
 ASSERT studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',price,'revision',3))->>'text'=corrected;
 ASSERT studio.studio_read_knowledge_answer(loc,'substo',actor,job)->'claims'=jsonb_build_array(prior,current_fact);
 ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,price,3,(current_fact->>'evidenceId')::uuid)->>'quote'=corrected;
 ASSERT (SELECT count(*)=4 FROM studio.studio_knowledge_statements WHERE location_id=loc AND status='approved');
 BEGIN
   PERFORM studio.studio_read_knowledge_answer(loc,'substo','foreign-reader',job);
   RAISE EXCEPTION 'An unauthorized actor opened the dated answer';
 EXCEPTION WHEN insufficient_privilege OR no_data_found THEN NULL;
 END;
 ASSERT studio.studio_knowledge_overview_children(loc,topic)#>'{statements}' @> jsonb_build_object(price,4);
 ASSERT NOT studio.studio_knowledge_overview_children(loc,topic)#>'{statements}' ? seasonal::text;

 passage:='I set the Standard orchard permit price at fifteen credits from 2099-01-01.';
 step:=pg_temp.stage(loc,actor,token,subject,topic,passage,jsonb_build_object('reads',jsonb_build_array(price),'changes',jsonb_build_array(
  jsonb_build_object('key','scheduled-price','op','revise','quote',passage,'text',passage,'targets',jsonb_build_array(price),
    'base',jsonb_build_object(price,4),'extra','{"claimScope":"Standard","effectiveDate":"2099-01-01","ownerCorrection":true}'::jsonb))));
 ASSERT (SELECT h.freshness->>'state'='scheduled' FROM studio.studio_knowledge_statement_heads h WHERE (location_id,id)=(loc,price));
 ASSERT studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',price))->>'text'=original;
 ASSERT studio.studio_knowledge_overview_children(loc,topic)#>'{statements}' @> jsonb_build_object(price,4);
 ASSERT studio.studio_knowledge_synthesis_snapshot(loc,topic)->'takeaways' @> jsonb_build_array(jsonb_build_object('id',price,'statement',original));
 ASSERT (SELECT revision=4 AND stored_head=5 FROM studio.studio_knowledge_maintenance_due(
   loc,subject,statement_timestamp()+interval '400 days',40) WHERE statement_id=price);
 ASSERT (SELECT revision=4 FROM studio.studio_knowledge_due_facts(
   loc,'substo',actor,subject,statement_timestamp()+interval '400 days',40) WHERE statement_id=price);
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_due_facts(loc,'substo',actor,subject,'2099-01-02',40) WHERE statement_id=price);
 passage:='I have decided the orchard office accepts applications on Tuesdays from 2099-01-01.';
 PERFORM pg_temp.stage(loc,actor,token,subject,topic,passage,jsonb_build_object('reads',jsonb_build_array(watched_fact),'changes',jsonb_build_array(
  jsonb_build_object('key','scheduled-hours','op','revise','quote',passage,'text',passage,'targets',jsonb_build_array(watched_fact),
    'base',jsonb_build_object(watched_fact,1),'extra','{"effectiveDate":"2099-01-01","ownerCorrection":true}'::jsonb))));
 ASSERT (SELECT head_revision=2 FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,watched_fact));
 UPDATE studio.studio_knowledge_watches SET enabled=false WHERE (location_id,id)=(loc,watch);
 ASSERT studio.studio_knowledge_maintenance_recheck(loc,'substo',actor,subject,statement_timestamp()+interval '400 days')=0;
 UPDATE studio.studio_knowledge_watches SET enabled=true WHERE (location_id,id)=(loc,watch);
 ASSERT studio.studio_knowledge_maintenance_recheck(loc,'substo',actor,subject,statement_timestamp()+interval '400 days')=1;
 ASSERT studio.studio_knowledge_maintenance_recheck(loc,'substo',actor,subject,statement_timestamp()+interval '400 days')=0;
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_checks c JOIN studio.studio_jobs j ON j.id=c.job_id
   WHERE (c.location_id,c.statement_id,c.watch_id)=(loc,watched_fact,watch)
     AND c.revision=1 AND c.stored_head=2 AND j.kind='studio.knowledge_watch');
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_checks WHERE (location_id,statement_id)=(loc,price));
 ASSERT studio.studio_knowledge_subject_quality(loc,'substo',actor,subject)
   @> '{"checks":{"facts":1,"jobs":1,"finished":0}}';

 ASSERT (SELECT studio.studio_knowledge_effective_revision(s)=1 AND head_revision=2 FROM studio.studio_knowledge_statements s
   WHERE (location_id,id)=(loc,watched_fact));
 ASSERT (studio.studio_knowledge_revision_effect(loc,watched_fact,1)).confirmed_at=(watched_freshness->>'confirmedAt')::timestamptz;



 passage:='I have decided that the Standard orchard entry opens at noon from 2025-03-01.';
 job:=(studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,NULL,passage,'subject',NULL,2)->>'jobId')::uuid;
 claim:=studio.studio_priority_device_command(token,'substo','claim',ask_capabilities)->0;
 ASSERT claim->>'id'=job::text,coalesce(claim::text,'No owner decision lease');
 lease:=jsonb_build_object('workerId','phase6-ask','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 draft:=jsonb_build_object('quote',passage,'text',passage,'target',NULL,'conflict',false,
   'effectiveDate','2025-03-01','claimScope','Standard','refreshClass','standard',
   'levels',jsonb_build_object('headline','Standard entry time','bullets',jsonb_build_array(
     jsonb_build_object('text','**Entry opens:** Access begins at noon.','citations','[0]'::jsonb),
     jsonb_build_object('text','**Effective date:** The entry time applies from 2025-03-01.','citations','[0]'::jsonb),
     jsonb_build_object('text','**Permit scope:** The policy applies to Standard.','citations','[0]'::jsonb)),
     'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(passage),'citations','[0]'::jsonb))));
 ASSERT studio.studio_priority_device_command(token,'substo','complete',lease||jsonb_build_object('result',
   jsonb_build_object('capability',lease->'capability','provider','codex','model','native-default',
     'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0,
     'answer',jsonb_build_object('outcome','unknown','claims','[]'::jsonb,'decision',draft))))='true';
 ASSERT studio.studio_read_knowledge_answer(loc,'substo',actor,job)#>>'{decision,status}'='applied';
 ASSERT (SELECT h.freshness->>'effectiveFrom'='2025-03-01' FROM studio.studio_knowledge_statement_heads h
   WHERE location_id=loc AND statement=passage);
 RAISE NOTICE 'Effective dates, separate scopes, completed Ask AI receipts, freshness and exact Undo passed.';
 PERFORM pg_temp.assert_effective_consumers(loc,actor,subject,topic,price,seasonal,original,corrected,
   'I set the Standard orchard permit price at fifteen credits from 2099-01-01.',watch);
END $$;
SET LOCAL ROLE service_role;
SELECT count(*) FROM studio.studio_knowledge_statement_heads WHERE location_id='phase6-validity' AND freshness IS NOT NULL;
RESET ROLE;
ROLLBACK;
