BEGIN;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT current_setting('fixture.topic_identity_legacy',true) IS DISTINCT FROM 'yes' $$;

CREATE FUNCTION pg_temp.topic(loc text, actor text, subject uuid, parent uuid, name text) RETURNS uuid LANGUAGE sql AS $$
  SELECT (studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,parent,name)->>'topicId')::uuid
$$;
CREATE FUNCTION pg_temp.preview(loc text, actor text, subject uuid, change jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_preview_knowledge_structure(loc,'substo',actor,subject,change)
$$;
CREATE FUNCTION pg_temp.apply(loc text, actor text, subject uuid, request uuid, change jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_apply_knowledge_structure(loc,'substo',actor,request,subject,change,
    CASE WHEN change->>'operation'<>'undo' THEN pg_temp.preview(loc,actor,subject,change)->>'token' END)
$$;
CREATE FUNCTION pg_temp.seed_statement(loc text, subject uuid, topic uuid, binding uuid, st uuid, ev uuid, rev bigint, quote text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE excerpt uuid;
BEGIN
  IF rev=1 THEN
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
    VALUES(loc,st,subject,topic,'approved','internal','{"kind":"participant_decision"}',1);
  END IF;
  excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,binding,quote,'{"path":"fixture.ts","line_start":2,"line_end":2}','{}');
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
  VALUES(loc,st,rev,quote,studio.studio_validate_revision_reading_levels(quote,studio.studio_knowledge_edit_levels(quote),ARRAY[ev],true,ARRAY[ev]),
    'Synthetic decision','approved');
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority,relation)
  VALUES(loc,st,rev,ev,excerpt,excerpt,jsonb_build_object('quote',quote),'internal','supports');
  PERFORM studio.studio_knowledge_record_quote_anchor(loc,st,rev,ev,excerpt,encode(sha256(convert_to(quote,'UTF8')),'hex'),0,octet_length(quote),quote);
  IF rev>1 THEN
    UPDATE studio.studio_knowledge_statements SET head_revision=rev WHERE (location_id,id)=(loc,st);
  END IF;
END $$;

DO $$
DECLARE
  loc text:='fixture-topic-identity'; actor text:='fixture-topic-owner'; member text:='fixture-topic-member';
  other_loc text:='fixture-topic-other'; outsider text:='fixture-topic-outsider';
  root uuid; second_root uuid; foreign_root uuid; a uuid; b uuid; c uuid; d uuid; branch uuid; untouched uuid; restricted uuid;
  st uuid:=gen_random_uuid(); second_st uuid:=gen_random_uuid(); old_ev uuid:=gen_random_uuid();
  current_ev uuid:=gen_random_uuid(); binding uuid; old_text text:='The irrigation gate opens at seven.';
  current_text text:='The irrigation gate opens at eleven.';
  change jsonb; proposal jsonb; impact jsonb; result jsonb; saved jsonb; reader jsonb; stamp jsonb;
  token text; grant_hash text:=md5('topic identity fixture')||md5('topic identity reader'); receipt uuid:=gen_random_uuid();
  rename_request uuid:=gen_random_uuid(); split_request uuid:=gen_random_uuid(); move_request uuid:=gen_random_uuid();
  merge_request uuid:=gen_random_uuid(); chain_request uuid:=gen_random_uuid(); undo_request uuid:=gen_random_uuid();
  new_topic uuid; turn uuid:=gen_random_uuid(); answer_job uuid; applied_id uuid; pending_id uuid;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Topic fixture',actor);
  PERFORM studio.studio_create_substo_location(other_loc,'Another Location',outsider);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'member');
  root:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Water systems','product',ARRAY['feature'])->>'topicId')::uuid;
  second_root:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Separate subject','product',ARRAY['feature'])->>'topicId')::uuid;
  foreign_root:=(studio.studio_create_knowledge_subject(other_loc,'substo',outsider,gen_random_uuid(),'Separate Location','product',ARRAY['feature'])->>'topicId')::uuid;
  a:=pg_temp.topic(loc,actor,root,root,'Water supply');
  b:=pg_temp.topic(loc,actor,root,root,'Irrigation');
  c:=pg_temp.topic(loc,actor,root,root,'Garden systems');
  d:=pg_temp.topic(loc,actor,root,a,'Sprinklers');
  branch:=pg_temp.topic(loc,actor,root,d,'Valves');
  untouched:=pg_temp.topic(loc,actor,root,root,'Weather');
  restricted:=pg_temp.topic(loc,actor,root,root,'Private');
  UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE location_id=loc AND id=restricted;

  binding:=studio.studio_knowledge_ensure_source(loc,root,'pasted_notes','Water plans');
  PERFORM pg_temp.seed_statement(loc,root,a,binding,st,old_ev,1,old_text);
  PERFORM pg_temp.seed_statement(loc,root,a,binding,st,current_ev,2,current_text);
  PERFORM pg_temp.seed_statement(loc,root,a,binding,second_st,gen_random_uuid(),1,'The pond has a separate feed.');
  saved:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,old_ev);
  ASSERT saved->>'quote'=old_text AND saved->>'positionStatus'='verified_text',saved::text;
  PERFORM studio.studio_manage_knowledge_coding_grant(loc,'substo',actor,root,'issue',NULL,grant_hash);

  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,model,stale,stale_since)
  SELECT loc,id,'Water plans','Overview','Saved brief',CASE WHEN id=a THEN ':owner-pinned' END,false,NULL
  FROM unnest(ARRAY[root,a,b,c,d,untouched]) ids(id);

  change:=jsonb_build_object('operation','rename','topicId',a,'name','Water network');
  token:=pg_temp.preview(loc,actor,root,change)->>'token';
  BEGIN
    PERFORM studio.studio_apply_knowledge_structure(loc,'substo',member,gen_random_uuid(),root,change,token);
    RAISE EXCEPTION 'Member applied a structural proposal';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_apply_knowledge_structure(loc,'substo',actor,gen_random_uuid(),root,change,NULL);
    RAISE EXCEPTION 'Explicit approval was accepted without a preview token';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object(
    'operation','pins','topicId',a,'namePinned',true,'positionPinned',false));
  ASSERT (pg_temp.preview(loc,actor,root,change)->>'blocked')::boolean;
  BEGIN
    PERFORM studio.studio_apply_knowledge_structure(loc,'substo',actor,rename_request,root,change,token);
    RAISE EXCEPTION 'Stale approval passed';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM studio.studio_rename_knowledge_topic(loc,'substo',actor,gen_random_uuid(),a,'Pinned rename');
    RAISE EXCEPTION 'Old command bypassed name pin';
  EXCEPTION WHEN SQLSTATE 'KST01' THEN NULL; END;
  PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object(
    'operation','pins','topicId',a,'namePinned',false,'positionPinned',true));
  token:=pg_temp.preview(loc,actor,root,change)->>'token';
  result:=studio.studio_apply_knowledge_structure(loc,'substo',actor,rename_request,root,change,token);
  ASSERT result=studio.studio_apply_knowledge_structure(loc,'substo',actor,rename_request,root,change,token);
  BEGIN
    PERFORM studio.studio_apply_knowledge_structure(loc,'substo',actor,rename_request,root,
      change||'{"name":"Changed retry"}',token);
    RAISE EXCEPTION 'Changed retry passed';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  ASSERT (SELECT position_pinned AND NOT name_pinned AND payload->>'name'='Water network'
    FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=a);
  ASSERT (SELECT h.actor='fixture-topic-owner' FROM studio.studio_knowledge_structure_history h
    WHERE location_id=loc AND id=rename_request);
  ASSERT (SELECT stale AND model=':owner-pinned' FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=a);
  ASSERT (SELECT NOT stale FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=untouched);

  change:=jsonb_build_object('operation','split','topicId',a,'name','Ponds','statementIds',jsonb_build_array(second_st));
  impact:=pg_temp.preview(loc,actor,root,change);
  ASSERT impact->>'statementCount'='1';
  saved:=pg_temp.apply(loc,actor,root,split_request,change);
  new_topic:=(saved->>'topicId')::uuid;
  ASSERT NOT studio.studio_knowledge_synthesis_settled(loc,new_topic);
  ASSERT studio.studio_knowledge_synthesis_settled(loc,untouched);
  ASSERT (SELECT topic_id=new_topic AND placement_version=1 AND head_revision=1 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=second_st);
  ASSERT (SELECT before_state#>>ARRAY['statements',second_st::text,'topic']=a::text
    AND after_state#>>ARRAY['statements',second_st::text,'topic']=new_topic::text
    FROM studio.studio_knowledge_structure_history WHERE location_id=loc AND id=split_request);
  ASSERT (SELECT parent_id=a FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=d);
  PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object('operation','undo','historyId',split_request));
  ASSERT studio.studio_knowledge_current_topic(loc,root,new_topic)=a;
  ASSERT (SELECT topic_id=a AND placement_version=2 AND head_revision=1 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=second_st);

  PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object(
    'operation','pins','topicId',a,'namePinned',false,'positionPinned',false));
  PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object(
    'operation','pins','topicId',branch,'namePinned',false,'positionPinned',true));
  change:=jsonb_build_object('operation','move','topicId',a,'destinationId',b);
  ASSERT (pg_temp.preview(loc,actor,root,change)->>'blocked')::boolean;
  ASSERT (pg_temp.preview(loc,actor,root,change||'{"operation":"merge"}')->>'blocked')::boolean;
  BEGIN
    PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),change);
    RAISE EXCEPTION 'Pinned descendant moved';
  EXCEPTION WHEN SQLSTATE 'KST01' THEN NULL; END;
  PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object(
    'operation','pins','topicId',branch,'namePinned',true,'positionPinned',false));
  PERFORM pg_temp.apply(loc,actor,root,move_request,change);
  ASSERT (SELECT parent_id=b AND depth=2 FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=a);
  ASSERT (SELECT parent_id=d AND depth=4 AND name_pinned FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=branch);
  PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object('operation','undo','historyId',move_request));
  ASSERT (SELECT parent_id=root AND depth=1 FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=a);
  ASSERT (SELECT parent_id=d AND depth=3 FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=branch);
  BEGIN
    PERFORM pg_temp.preview(loc,actor,root,change||jsonb_build_object('destinationId',d));
    RAISE EXCEPTION 'Cycle passed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM pg_temp.preview(loc,actor,root,change||jsonb_build_object('destinationId',second_root));
    RAISE EXCEPTION 'Cross-subject move passed';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM pg_temp.preview(loc,actor,root,change||jsonb_build_object('destinationId',foreign_root));
    RAISE EXCEPTION 'Cross-Location move passed';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM pg_temp.preview(other_loc,actor,foreign_root,change);
    RAISE EXCEPTION 'Cross-Location membership passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM pg_temp.preview(loc,actor,root,change||jsonb_build_object('destinationId',restricted));
    RAISE EXCEPTION 'Visibility-changing move passed';
  EXCEPTION WHEN SQLSTATE 'KST02' THEN NULL; END;
  BEGIN
    PERFORM pg_temp.preview(loc,actor,root,jsonb_build_object('operation','merge','topicId',restricted,'destinationId',b));
    RAISE EXCEPTION 'Restricted topic merge passed';
  EXCEPTION WHEN SQLSTATE 'KST02' THEN NULL; END;
  FOR i IN 1..8 LOOP
    untouched:=pg_temp.topic(loc,actor,root,CASE WHEN i=1 THEN root ELSE untouched END,'Deep '||i);
  END LOOP;
  BEGIN
    PERFORM pg_temp.preview(loc,actor,root,change||jsonb_build_object('destinationId',untouched));
    RAISE EXCEPTION 'Excess depth passed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- Existing review keeps its original topic ID and base revision. It can still apply after a merge.
  answer_job:=(studio.studio_enqueue_job(loc,'studio.knowledge_agent','{}','fixture-topic-identity-answer',actor,1)).id;
  INSERT INTO studio.studio_knowledge_answer_turns(location_id,request_id,app,actor,subject_id,topic_id,scope,question,job_id)
  VALUES(loc,turn,'substo',actor,root,a,'topic','When does the gate open?',answer_job);
  proposal:=jsonb_build_object('proposalId',receipt,'input',jsonb_build_object('operation','confirm','targetTopicId',a,
    'targetIds',jsonb_build_array(st),'baseVersions',jsonb_build_object(st,2),'reason','Fixture confirmation'),
    'evidence',jsonb_build_array(studio.studio_knowledge_attributed_evidence(
      loc,root,receipt,'owner_decision',current_text,'substo',actor,clock_timestamp(),'{}')));
  INSERT INTO studio.studio_knowledge_owner_decisions VALUES(loc,turn,receipt,root,proposal);
  INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,actor_clerk_user_id,receipt)
  VALUES(loc,receipt::text,gen_random_uuid(),'confirm','pending',root,'auto','substo',actor,proposal) RETURNING id INTO pending_id;
  INSERT INTO studio.studio_knowledge_statement_links(location_id,from_id,to_id,relation,evidence,added_by_change_id)
  VALUES(loc,st,second_st,'related_to','[]',pending_id);

  change:=jsonb_build_object('operation','merge','topicId',a,'destinationId',b);
  stamp:=studio.studio_knowledge_overview_children(loc,root);
  result:=pg_temp.apply(loc,actor,root,merge_request,change);
  ASSERT result->>'topicId'=b::text;
  ASSERT (SELECT parent_id=b AND depth=2 FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=d);
  ASSERT (SELECT topic_id=b AND head_revision=2 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=st);
  ASSERT studio.studio_knowledge_record_overview_stamp(loc,root,stamp)->>'outcome'='stale';
  ASSERT NOT (studio.studio_knowledge_overview_children(loc,root)->'topics') ? a::text;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_synthesis_candidates(loc) WHERE topic_id=a);
  ASSERT (SELECT model=':owner-pinned' AND brief='Saved brief' FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=a);
  ASSERT (SELECT review.receipt=proposal AND status='pending' FROM studio.studio_knowledge_changes review WHERE location_id=loc AND id=pending_id);

  ASSERT studio.studio_merge_knowledge_topics(loc,'substo',actor,chain_request,b,c)->>'topicId'=c::text;
  ASSERT studio.studio_merge_knowledge_topics(loc,'substo',actor,chain_request,b,c)->>'topicId'=c::text;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_structure_history WHERE location_id=loc AND id=chain_request)=1;
  ASSERT studio.studio_knowledge_current_topic(loc,root,a)=c AND studio.studio_knowledge_current_topic(loc,root,b)=c;
  ASSERT studio.studio_knowledge_current_topic(loc,root,new_topic)=c;
  BEGIN
    UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE location_id=loc AND id=c;
    ASSERT studio.studio_knowledge_current_topic(loc,root,a) IS NULL;
    ASSERT studio.studio_read_knowledge_coding_grant('substo',grant_hash,'read_citation',
      jsonb_build_object('statementId',st,'revision',1,'evidenceId',old_ev))->>'outcome'='unavailable';
    BEGIN
      PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object('operation','undo','historyId',chain_request));
      RAISE EXCEPTION 'Undo exposed a later private scope';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    -- Roll back this synthetic scope change before testing a successful Undo.
    RAISE SQLSTATE 'KTEST';
  EXCEPTION WHEN SQLSTATE 'KTEST' THEN NULL; END;
  ASSERT studio.studio_knowledge_current_topic(loc,second_root,a) IS NULL AND studio.studio_knowledge_current_topic(other_loc,foreign_root,a) IS NULL;
  reader:=studio.studio_knowledge_read(loc,root,'list_outline',jsonb_build_object('rootId',a),'owner');
  ASSERT reader->>'rootId'=c::text AND NOT (reader->'items' @> jsonb_build_array(jsonb_build_object('id',a)));
  reader:=studio.studio_knowledge_read(loc,root,'read_section',jsonb_build_object('id',a),'owner');
  ASSERT reader->>'id'=c::text;
  reader:=studio.studio_read_knowledge_coding_grant('substo',grant_hash,'read_topic',jsonb_build_object('topicId',a));
  ASSERT reader#>>'{data,path,-1,id}'=c::text AND reader#>'{data,items}' @> jsonb_build_array(jsonb_build_object('id',st)),reader::text;
  reader:=studio.studio_read_knowledge_coding_grant('substo',grant_hash,'read_citation',
    jsonb_build_object('statementId',st,'revision',1,'evidenceId',old_ev));
  ASSERT reader#>>'{data,quote}'=old_text AND reader#>>'{data,historical}'='true';
  ASSERT reader#>'{data,byteRange}'=jsonb_build_object('start',0,'end',octet_length(old_text));
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_links WHERE location_id=loc AND from_id=st AND to_id=second_st)=1;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,subject_id,id)=(loc,root,binding));

  change:=jsonb_build_object('operation','undo','historyId',chain_request);
  result:=pg_temp.apply(loc,actor,root,undo_request,change);
  ASSERT result=pg_temp.apply(loc,actor,root,undo_request,change);
  ASSERT studio.studio_knowledge_current_topic(loc,root,a)=b AND studio.studio_knowledge_current_topic(loc,root,b)=b;
  ASSERT (SELECT topic_id=b AND head_revision=2 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=st);
  ASSERT (SELECT parent_id=b FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=d);
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_structure_history WHERE location_id=loc AND reverts=chain_request)=1;

  result:=studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),receipt,'owner',NULL);
  ASSERT result->>'outcome'='applied',result::text;
  applied_id:=(result->>'changeId')::uuid;
  ASSERT applied_id=pending_id AND (SELECT topic_id=b AND head_revision=3 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=st);
  ASSERT (SELECT review.receipt#>>'{input,targetTopicId}'=a::text AND status='applied' FROM studio.studio_knowledge_changes review WHERE location_id=loc AND id=pending_id);
  BEGIN
    PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object('operation','undo','historyId',merge_request));
    RAISE EXCEPTION 'Undo overwrote a later change';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    UPDATE studio.studio_knowledge_structure_history h SET actor='forged' WHERE h.location_id=loc AND h.id=merge_request;
    RAISE EXCEPTION 'Structural history was mutable';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  -- A later revision of the only moved Statement also blocks an otherwise unchanged split restore.
  split_request:=gen_random_uuid();
  new_topic:=(pg_temp.apply(loc,actor,root,split_request,
    jsonb_build_object('operation','split','topicId',b,'name','Ponds','statementIds',jsonb_build_array(second_st)))->>'topicId')::uuid;
  PERFORM pg_temp.seed_statement(loc,root,new_topic,binding,second_st,gen_random_uuid(),2,'The pond has two feeds.');
  BEGIN
    PERFORM pg_temp.apply(loc,actor,root,gen_random_uuid(),jsonb_build_object('operation','undo','historyId',split_request));
    RAISE EXCEPTION 'Undo misplaced a later Statement version';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  ASSERT (SELECT topic_id=new_topic AND head_revision=2 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=second_st);
  ASSERT NOT has_function_privilege('authenticated','studio.studio_apply_knowledge_structure(text,text,text,uuid,uuid,jsonb,text)','execute');
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_structure_write(text,text,text,uuid,uuid,jsonb,text,jsonb)','execute');
END $$;

-- Keep compatibility with the deployed reader gate and command receipts.
DO $$
DECLARE
  loc text:='fixture-topic-legacy'; actor text:='fixture-legacy-owner'; fixture jsonb; subject uuid; a uuid; b uuid; st uuid;
  request uuid:=gen_random_uuid(); result jsonb;
BEGIN
  PERFORM set_config('fixture.topic_identity_legacy','yes',true);
  fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',encode(sha256(convert_to('fixture-topic-legacy','UTF8')),'hex'),'K6T9CBZ2');
  subject:=(fixture->>'subject')::uuid;
  a:=(fixture->>'alerts')::uuid;
  st:=(fixture->>'takeaway')::uuid;
  b:=pg_temp.topic(loc,actor,subject,subject,'Operations');
  result:=studio.studio_merge_knowledge_topics(loc,'substo',actor,request,a,b);
  ASSERT result=studio.studio_merge_knowledge_topics(loc,'substo',actor,request,a,b);
  ASSERT (SELECT topic_id=b FROM studio.studio_knowledge_insights WHERE (location_id,id)=(loc,st));
  ASSERT studio.studio_knowledge_read(loc,subject,'list_outline',jsonb_build_object('rootId',a),'owner')->>'rootId'=b::text;
  PERFORM pg_temp.apply(loc,actor,subject,gen_random_uuid(),jsonb_build_object('operation','undo','historyId',request));
  ASSERT (SELECT topic_id=a FROM studio.studio_knowledge_insights WHERE (location_id,id)=(loc,st));
END $$;

SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
