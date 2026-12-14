BEGIN;
\ir knowledge-phase6-paste-fixture.sql

CREATE FUNCTION pg_temp.add_creation_fact(loc text,actor text,token text,subject uuid,quote text,fact text,extra jsonb DEFAULT '{}')
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.stage(loc,actor,token,subject,subject,quote,jsonb_build_object('reads','[]'::jsonb,
   'changes',jsonb_build_array(jsonb_build_object('key','subject-fact','op','add','quote',quote,
     'text',fact,'base','{}'::jsonb,'extra',extra))));
END $$;

DO $$
DECLARE loc text:='phase7-creation'; owner text:='phase7-creation-owner'; neighbor text:='phase7-other';
  token text:=repeat('71',32); other_token text:=repeat('72',32); mac uuid; second_mac uuid; a uuid; b uuid; c uuid; draft uuid:=gen_random_uuid(); review uuid; other_review uuid;
  request_id uuid:=gen_random_uuid(); another_request uuid:=gen_random_uuid();
  atext text:='Orchard caps this at six baskets only before June.';
  aquote text:='Orchard cap is six baskets. '||repeat('x',322)||'💡 only before June.';
  btext text:='Orchard Market permits forty baskets (MARKER_MARKET).';
  ctext text:='Orchard caps this at one basket (MARKER_OTHER_LOCATION).';
  route jsonb:='{"requested":{"kind":"device_codex"},"candidates":[{"kind":"device_codex"}]}';
  claim jsonb; lease jsonb; stale_review uuid; result jsonb; research jsonb; exact jsonb; pin jsonb; sibling jsonb; stored jsonb; reopen jsonb;
  location_member text; another_draft uuid:=gen_random_uuid();
  done jsonb:='{"opening":{"direction":"question","facts":[]},"middle":{"direction":"explanation","facts":[0]},"close":{"direction":"recap","facts":[]},"gap":"partial"}';
  claim_args jsonb:='{"workerId":"creation-fixture","limit":1,"leaseSeconds":90,"textReady":true}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Synthetic Orchard location',owner);
 PERFORM studio.studio_create_substo_location(neighbor,'Synthetic other location',neighbor);
 INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc),(neighbor);
 mac:=public.test_knowledge_agent_pair(loc,owner,'SCRNCKCV',token);
 second_mac:=public.test_knowledge_agent_pair(neighbor,neighbor,'SCRNCKCW',other_token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),
   report=report||'{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,
     "knowledgeAgentBudgetVersion":1,"knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,
     "knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1,"knowledgeAgentAnswerVersion":2,
     "knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"],
     "subjectCreationVersion":1}'
 WHERE id IN (mac,second_mac);
 a:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 b:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'Market','product',ARRAY['feature'])->>'topicId')::uuid;
 c:=(studio.studio_create_knowledge_subject(neighbor,'substo',neighbor,gen_random_uuid(),'Other Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_learning_mode(neighbor,'substo',neighbor,c,NULL,'auto');
 PERFORM pg_temp.add_creation_fact(neighbor,neighbor,other_token,c,ctext,ctext);
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',owner,a,NULL,'auto');
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',owner,b,NULL,'auto');
 PERFORM pg_temp.add_creation_fact(loc,owner,token,a,aquote,atext);
 PERFORM pg_temp.add_creation_fact(loc,owner,token,b,btext,btext);
 PERFORM pg_temp.add_creation_fact(loc,owner,token,a,'Orchard limits expired in 2024 (MARKER_EXPIRED).','Orchard limits expired in 2024 (MARKER_EXPIRED).',
   '{"effectiveDate":"2024-01-01","effectiveUntil":"2025-01-01"}');
 PERFORM pg_temp.add_creation_fact(loc,owner,token,a,'Orchard caps triple in 2099 (MARKER_FUTURE).','Orchard caps triple in 2099 (MARKER_FUTURE).',
   '{"effectiveDate":"2099-01-01","claimScope":"Future rules"}');
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',owner,a,NULL,'ask');
 PERFORM pg_temp.add_creation_fact(loc,owner,token,a,'Orchard plans a new cap (MARKER_PENDING).','Orchard plans a new cap (MARKER_PENDING).');

 research:=studio.studio_subject_creation_research(loc,'substo',owner,a,'orchard');
 ASSERT jsonb_array_length(research)=1 AND research#>>'{0,quote}'=aquote AND research#>>'{0,text}'=atext,research::text;
 ASSERT research#>'{0,byteRange}'=jsonb_build_object('start',0,'end',octet_length(aquote)),research::text;
 ASSERT research#>>'{0,quoteSha256}'=encode(sha256(convert_to(aquote,'UTF8')),'hex');
 exact:=research->0;
 sibling:=studio.studio_subject_creation_research(loc,'substo',owner,b,'orchard')->0;
 ASSERT sibling->>'text'=btext AND sibling->>'statementId'<>exact->>'statementId';
 ASSERT studio.studio_subject_creation_research(loc,'substo',owner,a,'zoological nonmatching')='[]';
 BEGIN
   PERFORM studio.studio_subject_creation_research(loc,'substo',owner,NULL,'orchard');
   RAISE EXCEPTION 'Missing subject accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN
   PERFORM studio.studio_subject_creation_research(neighbor,'substo',neighbor,a,'orchard');
   RAISE EXCEPTION 'Cross-Location subject accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;

 INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
 VALUES(loc,draft,'content','MARKER_OLD_DRAFT','{"stage":"idea","script":"MARKER_OLD_SCRIPT"}');
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
 VALUES(loc,another_draft,'reference','MARKER_LIBRARY','{"description":"MARKER_LIBRARY_TEXT"}');
 INSERT INTO studio.studio_record_links(location_id,source_id,target_id) VALUES(loc,draft,another_draft);
 UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,is_our_business}','true') WHERE (location_id,id)=(loc,b);
 INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload,version)
 VALUES('LOCATION',loc,'location.business','{"identity":{"summary":{"status":"known","value":"MARKER_PROFILE"}}}',1);
 INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
 VALUES(loc,'substo','phase7-creation-teammate','member');
 result:=studio.studio_enqueue_subject_creation(loc,'substo',owner,draft,1,a,'orchard',request_id,route);
 review:=(result->>'reviewId')::uuid;
 ASSERT studio.studio_enqueue_subject_creation(loc,'substo',owner,draft,1,a,'orchard',request_id,route)=result;
 BEGIN
   PERFORM studio.studio_enqueue_subject_creation(loc,'substo',owner,draft,1,b,'orchard',request_id,route);
   RAISE EXCEPTION 'Reused request changed subject';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 SELECT snapshot INTO STRICT stored FROM studio.studio_idea_reviews WHERE id=review;
 pin:=stored#>'{pins,0}';
 ASSERT stored->>'subjectId'=a::text AND pin->>'evidenceId'=exact->>'evidenceId'
   AND NOT (stored::text LIKE '%MARKER%' OR stored::text LIKE '%💡%' OR stored::text LIKE '%forty%'),stored::text;
 ASSERT studio.studio_subject_creation_open(neighbor,'substo',neighbor,review,false) IS NULL;
 ASSERT studio.studio_subject_creation_open(loc,'substo','phase7-creation-teammate',review,false) IS NULL;
 BEGIN
   PERFORM studio.studio_subject_creation_open(loc,'substo',owner,review,true);
   RAISE EXCEPTION 'Incomplete proposal was applied';
 EXCEPTION WHEN serialization_failure THEN NULL; END;

 claim:=studio.studio_text_device_command(token,'substo','claim',claim_args)->0;
 ASSERT claim#>>'{payload,promptVersion}'='studio.subject-creation.v1',coalesce(claim::text,'No lease');
 ASSERT claim#>>'{payload,snapshot,items,0,quote}'=aquote AND claim#>>'{payload,snapshot,items,0,evidenceId}'=exact->>'evidenceId';
 ASSERT (claim#>'{payload,snapshot}')-ARRAY['mode','focus','items']='{}' AND claim::text NOT LIKE '%MARKER%';
 RAISE NOTICE 'PHASE7-LEASE %',claim#>'{payload,snapshot}';
 lease:=jsonb_build_object('workerId','creation-fixture','jobId',claim->'id','leaseToken',claim->'lease_token');
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',lease||jsonb_build_object(
     'result',jsonb_build_object('output',jsonb_set(done,'{middle,facts}','[1]'),'provider','codex','model','native-default')));
   RAISE EXCEPTION 'Fabricated citation was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',lease||jsonb_build_object(
     'result',jsonb_build_object('output',jsonb_set(done,'{middle,facts}',jsonb_build_array(sibling->'evidenceId')),'provider','codex','model','native-default')));
   RAISE EXCEPTION 'Other subject citation was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',lease||jsonb_build_object(
     'result',jsonb_build_object('output',done,'provider','codex','model','native-default','webSources',
       '[{"url":"https://example.test/phase7","title":"MARKER_WEB","quote":"Unrequested external input"}]'::jsonb)));
   RAISE EXCEPTION 'Web material was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT studio.studio_text_device_command(token,'substo','complete',lease||jsonb_build_object(
   'result',jsonb_build_object('output',done,'provider','codex','model','native-default')))='true';
 reopen:=studio.studio_subject_creation_open(loc,'substo',owner,review,false);
 ASSERT reopen->>'state'='done' AND reopen->'result'=done AND reopen#>>'{items,0,quote}'=aquote,reopen::text;
 ASSERT studio.studio_subject_creation_citation(loc,'substo',owner,review,(exact->>'statementId')::uuid,
   (exact->>'revision')::bigint,(exact->>'evidenceId')::uuid)->>'quote'=aquote;
 ASSERT studio.studio_subject_creation_citation(loc,'substo',owner,review,(sibling->>'statementId')::uuid,
   (sibling->>'revision')::bigint,(sibling->>'evidenceId')::uuid) IS NULL;
 ASSERT studio.studio_subject_creation_citation(loc,'substo',owner,review,(exact->>'statementId')::uuid,
   (exact->>'revision')::bigint+1,(exact->>'evidenceId')::uuid) IS NULL;

 ASSERT studio.studio_subject_creation_open(loc,'substo',owner,review,true)->>'applied'='true';
 ASSERT studio.studio_subject_creation_open(loc,'substo',owner,review,true)->>'applied'='true';
 ASSERT studio.studio_subject_creation_options(loc,'substo',owner,draft)#>>'{recent,0,applied}'='true';
 ASSERT (SELECT (payload->>'script',version)=(('MARKER_OLD_SCRIPT')::text,1::bigint) FROM studio.studio_records WHERE id=draft);
 RAISE NOTICE 'PHASE7-REOPEN %',studio.studio_subject_creation_open(loc,'substo',owner,review,false);

 -- Changing evidence visibility after admission cancels a queued dispatch.
 other_review:=(studio.studio_enqueue_subject_creation(loc,'substo',owner,draft,1,a,'orchard',another_request,route)->>'reviewId')::uuid;
 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,a);
 ASSERT studio.studio_text_device_command(token,'substo','claim',claim_args)='[]';
 ASSERT studio.studio_subject_creation_open(loc,'substo',owner,review,false)->>'state'='stale';
 ASSERT studio.studio_subject_creation_citation(loc,'substo',owner,review,(exact->>'statementId')::uuid,
   (exact->>'revision')::bigint,(exact->>'evidenceId')::uuid) IS NULL;
 ASSERT (SELECT status='cancelled' FROM studio.studio_jobs WHERE id=(SELECT job_id FROM studio.studio_idea_reviews WHERE id=other_review));
 UPDATE studio.studio_knowledge_topics SET payload=payload-'visibility' WHERE (location_id,id)=(loc,a);

 -- An in-flight job must withhold its result if authority changes before completion.
 stale_review:=(studio.studio_enqueue_subject_creation(loc,'substo',owner,draft,1,a,'orchard',gen_random_uuid(),route)->>'reviewId')::uuid;
 claim:=studio.studio_text_device_command(token,'substo','claim',claim_args)->0;
 lease:=jsonb_build_object('workerId','creation-fixture','jobId',claim->'id','leaseToken',claim->'lease_token');
 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,a);
 ASSERT studio.studio_text_device_command(token,'substo','complete',lease||jsonb_build_object(
   'result',jsonb_build_object('output',done,'provider','codex','model','native-default')))='true';
 ASSERT (SELECT r.result IS NULL AND r.stale_at_completion FROM studio.studio_idea_reviews r WHERE r.id=stale_review);
 UPDATE studio.studio_knowledge_topics SET payload=payload-'visibility' WHERE (location_id,id)=(loc,a);

 -- An effective revision change invalidates an admitted claim even when the quote text repeats.
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,level_state,reason,original_status)
 VALUES(loc,(exact->>'statementId')::uuid,2,atext,'derive','New fixture revision','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority,relation)
 SELECT location_id,statement_id,2,evidence_id,payload,snapshot,authority,relation
 FROM studio.studio_knowledge_statement_evidence
 WHERE (location_id,statement_id,revision_no,evidence_id)=(loc,(exact->>'statementId')::uuid,1,(exact->>'evidenceId')::uuid);
 INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,
   excerpt_id,unit_hash,start_byte,end_byte,quote,native_position_verified,reason,paste_version_id,paste_ordinal)
 SELECT location_id,statement_id,2,evidence_id,status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote,
   native_position_verified,reason,paste_version_id,paste_ordinal
 FROM studio.studio_knowledge_quote_anchors
 WHERE (location_id,statement_id,revision_no,evidence_id)=(loc,(exact->>'statementId')::uuid,1,(exact->>'evidenceId')::uuid);
 UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE (location_id,id)=(loc,(exact->>'statementId')::uuid);
 ASSERT studio.studio_subject_creation_open(loc,'substo',owner,review,false)->>'state'='stale';
 ASSERT studio.studio_subject_creation_research(loc,'substo',owner,a,'orchard')#>>'{0,revision}'='2';
 ASSERT studio.studio_subject_creation_research(loc,'substo',owner,a,'orchard')#>>'{0,quote}'=aquote;
 ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner,(exact->>'statementId')::uuid,1,(exact->>'evidenceId')::uuid)->>'quote'=aquote;
 ASSERT studio.studio_subject_creation_citation(loc,'substo',owner,review,(exact->>'statementId')::uuid,2,(exact->>'evidenceId')::uuid) IS NULL;

 PERFORM studio.studio_queue_knowledge_intake(loc,'substo',owner,a,a,gen_random_uuid(),
   convert_to('MARKER_LOCAL_ONLY','UTF8'),'MARKER_LOCAL_ONLY',true);
 BEGIN
   PERFORM studio.studio_subject_creation_research(loc,'substo',owner,a,'orchard');
   RAISE EXCEPTION 'A subject with local-only paste data reached the text route';
 EXCEPTION WHEN no_data_found THEN NULL; END;

 SELECT id INTO STRICT location_member FROM studio.studio_location_members
 WHERE (location_id,location_app,clerk_user_id)=(loc,'substo',owner);
 DELETE FROM public."UserLocationRole" WHERE id=location_member;
 BEGIN
   PERFORM studio.studio_subject_creation_open(loc,'substo',owner,review,false);
   RAISE EXCEPTION 'Revoked member could open saved work';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT NOT has_function_privilege('authenticated','studio.studio_subject_creation_open(text,text,text,uuid,boolean)','EXECUTE');
 RAISE NOTICE 'Phase 7.1 selected subject, exact evidence, device claim, saved work, application and access fences passed.';
END $$;
ROLLBACK;
