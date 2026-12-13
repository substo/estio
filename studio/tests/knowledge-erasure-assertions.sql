BEGIN;
CREATE FUNCTION pg_temp.paste_evidence(loc text, st uuid, rev bigint, ev uuid, submission uuid, quote text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v uuid; body bytea; part uuid;
BEGIN
  SELECT u.version_id,u.body INTO STRICT v,body FROM studio.studio_knowledge_paste_versions pv
  JOIN studio.studio_knowledge_paste_units u ON (u.location_id,u.version_id)=(pv.location_id,pv.id)
  WHERE (pv.location_id,pv.submission_id,u.ordinal)=(loc,submission,0);
  part:=studio.studio_knowledge_paste_part_id(v,0);
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority,relation,captured_at)
  VALUES(loc,st,rev,ev,jsonb_build_object('submissionId',submission,'sourceRevisionId',v,'partId',part,'ordinal',0,
    'startByte',0,'endByte',octet_length(quote),'quote',quote),
    '{"origin":"paste","title":"Pasted text","positionStatus":"verified"}','internal','supports',clock_timestamp());
  PERFORM studio.studio_knowledge_record_quote_anchor(loc,st,rev,ev,encode(sha256(body),'hex'));
END $$;

CREATE FUNCTION pg_temp.levels(body text, ev uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_validate_revision_reading_levels(body,studio.studio_knowledge_edit_levels(body),ARRAY[ev],true,ARRAY[ev])
$$;

DO $$
DECLARE
  loc text:='fixture-erasure'; actor text:='fixture-erasure-owner'; member text:='fixture-erasure-member';
  outside text:='fixture-erasure-outside'; outsider text:='fixture-erasure-outsider'; subj uuid; foreign_subj uuid;
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); same_a uuid:=gen_random_uuid(); same_b uuid:=gen_random_uuid();
  va uuid; v_same_b uuid; binding uuid; req uuid:=gen_random_uuid(); pending uuid:=gen_random_uuid(); change uuid;
  anchor_a uuid:=gen_random_uuid(); anchor_b uuid:=gen_random_uuid(); st uuid:=gen_random_uuid();
  marker text:='Erasure fixture harbour-cobalt-731.'; independent text:='The desk has a lantern.';
  profile uuid:=gen_random_uuid(); generation uuid:=gen_random_uuid(); retired_generation uuid:=gen_random_uuid();
  turn uuid:=gen_random_uuid(); answer_job uuid; paste_job uuid; p jsonb; out jsonb;
  rel record; leaks boolean; revision bigint;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Erasure fixture',actor);
  PERFORM studio.studio_create_substo_location(outside,'Independent Location',outsider);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'member');
  subj:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Erasure fixture subject','product',ARRAY['feature'])->>'topicId')::uuid;
  foreign_subj:=(studio.studio_create_knowledge_subject(outside,'substo',outsider,gen_random_uuid(),'Other subject','product',ARRAY['feature'])->>'topicId')::uuid;
  binding:=studio.studio_knowledge_ensure_source(loc,subj,'pasted_notes','Pasted notes');
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,a,convert_to(marker,'UTF8'),marker);
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,b,convert_to(independent,'UTF8'),independent);
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,same_a,convert_to(independent,'UTF8'),independent);
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,same_b,convert_to(independent,'UTF8'),independent);
  PERFORM studio.studio_queue_knowledge_intake(outside,'substo',outsider,foreign_subj,NULL,a,convert_to(marker,'UTF8'),marker);
  SELECT version_id,job_id INTO STRICT va,paste_job FROM studio.studio_knowledge_paste_runs WHERE (location_id,submission_id)=(loc,a);
  SELECT version_id INTO STRICT v_same_b FROM studio.studio_knowledge_paste_runs WHERE (location_id,submission_id)=(loc,same_b);

  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
    VALUES(loc,st,subj,subj,'approved','internal',jsonb_build_object('oldReason',marker),1);
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
    VALUES(loc,st,1,marker,pg_temp.levels(marker,anchor_a),marker,'approved');
  PERFORM pg_temp.paste_evidence(loc,st,1,anchor_a,a,marker);
  PERFORM pg_temp.paste_evidence(loc,st,1,anchor_b,b,independent);
  revision:=studio.studio_knowledge_append_revision(loc,st,marker||' '||independent,
    pg_temp.levels(marker||' '||independent,anchor_a),'current',marker,'approved','substo',actor);
  PERFORM studio.studio_knowledge_carry_evidence(loc,st,1,st,revision);
  UPDATE studio.studio_knowledge_statements SET head_revision=revision WHERE (location_id,id)=(loc,st);

  INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
    actor_clerk_user_id,receipt,reason,paste_version_id,paste_ordinal)
    VALUES(loc,pending::text,gen_random_uuid(),'revise','applied',subj,'auto','substo',actor,
      jsonb_build_object('text',marker),marker,va,0) RETURNING id INTO change;
  INSERT INTO studio.studio_knowledge_change_effects(location_id,change_id,statement_id,role,previous_revision,previous_status,new_revision)
    VALUES(loc,change,st,'revised',1,'approved',2);

  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,cited_insight_ids,version,stale,stale_since)
    VALUES(loc,subj,marker,marker,marker,ARRAY[st],1,false,NULL);
  INSERT INTO studio.studio_knowledge_overview_stamps(location_id,topic_id,generation,children)
    VALUES(loc,subj,1,jsonb_build_object('statements',jsonb_build_object(st,2)));
  answer_job:=(studio.studio_enqueue_job(loc,'studio.knowledge_agent',jsonb_build_object('question',marker),'fixture-erase-old-answer',actor,1)).id;
  INSERT INTO studio.studio_knowledge_answer_turns(location_id,request_id,app,actor,subject_id,scope,question,job_id,answer,discussion_id)
  VALUES(loc,turn,'substo',actor,subj,'subject',marker,answer_job,
    jsonb_build_object('outcome','known','claims',jsonb_build_array(jsonb_build_object(
      'statementId',st,'revision',1,'evidenceId',anchor_a,'text',marker))),change);
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),result=jsonb_build_object('text',marker) WHERE id=answer_job;
  INSERT INTO public."UserNotification" VALUES(turn::text,loc,'studio_knowledge_change',marker,marker,jsonb_build_object('runId',answer_job));
  UPDATE studio.studio_knowledge_paste_runs SET staged=jsonb_build_object('text',marker) WHERE (location_id,submission_id)=(loc,a);
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,anchor_a)->>'quote'=marker;

  INSERT INTO studio.studio_knowledge_embedding_profiles(location_id,id,model_id,model_revision,adapter_version,dimensions,encoding)
  VALUES(loc,profile,'fixture','1','1',3,
    '{"fileHashes":{"model":"fixture"},"tokenizer":"fixture","queryPrefix":"","passagePrefix":"","pooling":"mean","normalized":true}');
  INSERT INTO studio.studio_knowledge_embedding_generations(location_id,id,profile_id,dimensions,state)
    VALUES(loc,generation,profile,3,'active'),(loc,retired_generation,profile,3,'building');
  PERFORM studio.studio_enqueue_knowledge_embedding_head(h,generation) FROM studio.studio_knowledge_lexical_heads h
    WHERE (h.location_id,h.statement_id)=(loc,st);
  INSERT INTO studio.studio_knowledge_embedding_vectors
  SELECT w.location_id,w.subject_id,g.id,profile,3,w.statement_id,w.revision_no,w.passage_no,w.input_hash,'[1,0,0]'::test_vector.vector
    FROM studio.studio_knowledge_embedding_work w CROSS JOIN (VALUES(generation),(retired_generation)) g(id)
    WHERE w.location_id=loc;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_embedding_vectors WHERE location_id=loc)=2;
  UPDATE studio.studio_knowledge_embedding_generations SET state='retired' WHERE (location_id,id)=(loc,retired_generation);

  BEGIN
    PERFORM studio.studio_preview_knowledge_erasure(loc,'substo',member,'paste',a);
    RAISE EXCEPTION 'Member erased data';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT studio.studio_preview_knowledge_erasure(outside,'substo',outsider,'paste',b) IS NULL;
  ASSERT NOT has_function_privilege('authenticated','studio.studio_request_knowledge_erasure(text,text,text,uuid,text,uuid,integer,text)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','studio.studio_replay_knowledge_erasure(text,uuid,text,uuid,text,text,timestamptz,jsonb)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','studio.studio_confirm_knowledge_erasure_store(text,uuid,text,text)','EXECUTE');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_erasure_permits','INSERT');
  BEGIN
    UPDATE studio.studio_knowledge_statement_revisions SET full_text='invalid' WHERE (location_id,statement_id,revision_no)=(loc,st,1);
    RAISE EXCEPTION 'Ordinary write opened sealed history';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;

  p:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'paste',a);
  UPDATE studio.studio_jobs SET last_error_message=marker WHERE id=paste_job;
  ASSERT studio.studio_request_knowledge_erasure(loc,'substo',actor,req,'paste',a,1,p->>'stamp')->>'outcome'='stale';
  p:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subj,a);
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'forever',p->>'stamp',gen_random_uuid(),true)->>'outcome'='ok';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,anchor_a)->>'quote'=marker;
  p:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'paste',a);
  ASSERT p @> '{"version":1,"counts":{"citation":2,"revision":2,"turn":1}}',p::text;
  SET CONSTRAINTS ALL DEFERRED;
  out:=studio.studio_request_knowledge_erasure(loc,'substo',actor,req,'paste',a,1,p->>'stamp');
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT out @> '{"outcome":"accepted","replayed":false,"pending":{"object":1,"device":1,"database_retention":1,"browser":1,"restore":1}}',out::text;
  ASSERT out->>'databaseAppliedAt' IS NOT NULL;
  ASSERT studio.studio_request_knowledge_erasure(loc,'substo',actor,req,'paste',a,1,p->>'stamp')=out||'{"replayed":true}'::jsonb;
  ASSERT studio.studio_request_knowledge_erasure(loc,'substo',actor,gen_random_uuid(),'paste',a,1,p->>'stamp')=out||'{"replayed":true}'::jsonb;
  ASSERT studio.studio_knowledge_undo_change(loc,'substo',actor,gen_random_uuid(),pending::text)->>'outcome'='erased';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,anchor_a)='{"status":"erased"}';
  ASSERT studio.studio_knowledge_resolve_evidence(outside,'substo',outsider,st,1,anchor_a)='{"status":"unavailable"}';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,anchor_b)->>'quote'=independent;
  ASSERT studio.studio_read_knowledge_answers(loc,'substo',actor,subj)#>>'{0,erased}'='true';
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,a,convert_to(marker,'UTF8'),marker)=a;
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,a,0) IS NULL;
  ASSERT studio.studio_read_knowledge_paste(outside,'substo',outsider,foreign_subj,a,0)->>'text'=marker;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(loc,binding) AND enabled);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_statement_heads
    WHERE (location_id,id,head_revision,status,statement)=(loc,st,3,'approved',independent));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_vectors WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_passages WHERE location_id=loc AND statement_id=st AND revision_no<3);
  PERFORM studio.studio_advance_knowledge_embeddings(loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_work WHERE location_id=loc AND statement_id=st AND revision_no<3);
  ASSERT NOT EXISTS (SELECT FROM public."UserNotification" WHERE id=turn::text);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_permits);

  -- Scan all scoped base tables, including bytea represented in JSON by hex.
  FOR rel IN SELECT table_name FROM information_schema.columns c
    JOIN information_schema.tables t USING(table_schema,table_name)
    WHERE table_schema='studio' AND column_name='location_id' AND table_type='BASE TABLE'
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM studio.%I r WHERE location_id=$1
      AND (position($2 in to_jsonb(r)::text)>0 OR position($3 in to_jsonb(r)::text)>0))',rel.table_name)
      INTO leaks USING loc,marker,encode(convert_to(marker,'UTF8'),'hex');
    ASSERT NOT leaks,'Marker remains in '||rel.table_name;
  END LOOP;

  p:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'paste',same_a);
  ASSERT studio.studio_request_knowledge_erasure(loc,'substo',actor,gen_random_uuid(),'paste',same_a,1,p->>'stamp')->>'outcome'='accepted';
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,same_b,0)->>'text'=independent;
  ASSERT (SELECT sha256=sha256(convert_to(independent,'UTF8')) FROM studio.studio_knowledge_paste_versions
    WHERE (location_id,id)=(loc,v_same_b));
  RAISE NOTICE 'Explicit paste erasure, sealed history, independent support, old answer, vectors and isolation passed.';
END $$;
DO $$
DECLARE
  loc text:='fixture-erasure-sources'; actor text:='fixture-erasure-sources-owner';
  subject_a uuid; subject_b uuid; watched uuid; binding uuid; published_binding uuid; library_id uuid:=gen_random_uuid();
  independent_id uuid:=gen_random_uuid(); narrative_job uuid; upload studio.studio_uploads; digest text;
  st uuid:=gen_random_uuid(); ev uuid:=gen_random_uuid(); original_excerpt uuid; watch_excerpt uuid;
  marker text:='Erasure fixture library-amber-582.'; watch_marker text:='Erasure fixture watch-olive-264.';
  independent text:='The desk has a lantern.'; p jsonb; out jsonb;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Library erasure fixture',actor);
  subject_a:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Subject A','product',ARRAY['feature'])->>'topicId')::uuid;
  subject_b:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Subject B','product',ARRAY['feature'])->>'topicId')::uuid;
  watched:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',
    jsonb_build_object('subjectId',subject_a,'sourceType','web_page','cadenceHours',24,'authority','expert',
      'target',jsonb_build_object('url','https://example.test/olive-264')))->>'id')::uuid;
  SELECT id INTO STRICT binding FROM studio.studio_knowledge_subject_sources s WHERE (s.location_id,s.original_watch_id)=(loc,watched);
  watch_excerpt:=studio.studio_knowledge_save_excerpt(loc,subject_a,binding,watch_marker,'{"ordinal":2}','{}');
  PERFORM studio.studio_save_record(loc,library_id,'reference',marker,
    jsonb_build_object('description',marker,'knowledgeWatch',jsonb_build_object('id',watched)),0,actor);
  PERFORM studio.studio_save_record(loc,independent_id,'reference',independent,jsonb_build_object('description',independent),0,actor);
  published_binding:=studio.studio_knowledge_ensure_source(loc,subject_b,'library_item',marker,'{}',NULL,library_id);
  original_excerpt:=studio.studio_knowledge_save_excerpt(loc,subject_b,published_binding,marker,
    jsonb_build_object('recordId',library_id,'line_start',4),'{}');
  ASSERT EXISTS (SELECT FROM studio.studio_search_docs WHERE (location_id,record_id,body)=(loc,library_id,marker));

  SET CONSTRAINTS ALL DEFERRED;
  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision)
    VALUES(loc,st,subject_b,subject_b,'approved','internal',1);
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
    VALUES(loc,st,1,marker,pg_temp.levels(marker,ev),marker,'approved');
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority,relation)
    VALUES(loc,st,1,ev,original_excerpt,library_id,jsonb_build_object('quote',marker),'internal','supports');
  PERFORM studio.studio_knowledge_record_quote_anchor(loc,st,1,ev,original_excerpt,encode(sha256(convert_to(marker,'UTF8')),'hex'),
    0,octet_length(marker),marker);
  SET CONSTRAINTS ALL IMMEDIATE;
  p:=studio.studio_library_delete_preview(loc,'substo',actor,library_id);
  ASSERT studio.studio_library_delete_checked(loc,'substo',actor,library_id,p->>'impactVersion','{}',true,true)->>'outcome'='ok';
  ASSERT studio.studio_bin_finish_claimed_purge(loc,'library',library_id);
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,ev)->>'quote'=marker;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_search_docs WHERE (location_id,record_id)=(loc,library_id));
  narrative_job:=(studio.studio_enqueue_job(loc,'studio.character_sheet',
    jsonb_build_object('recordId',independent_id,'notes',independent),NULL,actor,1)).id;
  p:=studio.studio_knowledge_watch_impact(loc,'substo',actor,subject_a,watched);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,subject_a,watched,gen_random_uuid(),'bin',p->>'stamp')->>'outcome'='ok';
  ASSERT (studio.studio_purge_knowledge_watch(loc,binding,clock_timestamp())->>'outcome')='ok';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watched);
  p:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'watch',watched);
  ASSERT p @> '{"counts":{"watch":1,"library":1,"binding":2,"citation":1}}',p::text;
  ASSERT jsonb_array_length(p->'subjectIds')=2;
  out:=studio.studio_request_knowledge_erasure(loc,'substo',actor,gen_random_uuid(),'watch',watched,1,p->>'stamp');
  ASSERT out->>'outcome'='accepted',out::text;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,ev)='{"status":"erased"}';
  ASSERT (SELECT status='rejected' FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,st));
  ASSERT (SELECT name='Erased source' FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(loc,published_binding));
  ASSERT EXISTS (SELECT FROM studio.studio_jobs WHERE id=narrative_job AND status='queued');
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id,title)=(loc,independent_id,independent));
  upload:=studio.studio_create_upload(loc,'substo',actor,gen_random_uuid(),independent_id,'amber-fixture.ogg','audio/ogg',100,'test-media');
  digest:=encode(sha256(convert_to(jsonb_build_array(upload.bucket_id,upload.object_key)::text,'UTF8')),'hex');
  p:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'library',independent_id);
  ASSERT p @> '{"counts":{"upload":1,"object":1}}',p::text;
  out:=studio.studio_request_knowledge_erasure(loc,'substo',actor,gen_random_uuid(),'library',independent_id,1,p->>'stamp');
  ASSERT out @> '{"outcome":"accepted","pending":{"object":3}}',out::text;
  ASSERT EXISTS (SELECT FROM studio.studio_list_knowledge_erasure_work(loc,(out->>'requestId')::uuid) r
    WHERE (r.store,r.address)=('object',digest));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_uploads u WHERE (u.location_id,u.id)=(loc,upload.id));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(loc,independent_id));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_search_docs WHERE (location_id,record_id)=(loc,independent_id));
  ASSERT (SELECT result IS NULL AND payload='{}' AND status='cancelled' FROM studio.studio_jobs WHERE id=narrative_job);
  BEGIN
    PERFORM studio.studio_save_record(loc,library_id,'reference',marker,'{}',0,actor);
    RAISE EXCEPTION 'Erased Library ID was restored';
  EXCEPTION WHEN SQLSTATE 'KW010' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_save_record(loc,gen_random_uuid(),'reference',marker,
      jsonb_build_object('knowledgeWatch',jsonb_build_object('id',watched)),0,actor);
    RAISE EXCEPTION 'Erased watch imported a replacement';
  EXCEPTION WHEN SQLSTATE 'KW010' THEN NULL; END;
  RAISE NOTICE 'Retired watch, cross-subject Library citation, independent record and Library full-text purge passed.';
END $$;

DO $$
DECLARE
  loc text:='fixture-erasure-restore'; actor text:='fixture-erasure-restore-owner';
  subject uuid; original uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); absent uuid:=gen_random_uuid(); job uuid; out jsonb;
  marker text:='Restore fixture aspen-violet-908.';
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Restored Location',actor);
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Restored subject','product',ARRAY['feature'])->>'topicId')::uuid;
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,NULL,original,convert_to(marker,'UTF8'),marker);
  -- Restored rows predate the erasure ledger. Reapply the external receipt before exposing reads or jobs.
  out:=studio.studio_replay_knowledge_erasure(loc,req,'paste',original,'substo',actor,clock_timestamp());
  ASSERT out @> '{"outcome":"accepted","pending":{"restore":1,"database_retention":1}}';
  ASSERT studio.studio_replay_knowledge_erasure(loc,req,'paste',original,'substo',actor,clock_timestamp())=out;
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subject,original,0) IS NULL;
  ASSERT EXISTS (SELECT FROM studio.studio_export_knowledge_erasure_ledger(loc) r WHERE r."requestId"=req);
  ASSERT EXISTS (SELECT FROM studio.studio_list_knowledge_erasure_work(loc,req) r WHERE (r.store,r.address)=('restore','inventory'));
  ASSERT studio.studio_confirm_knowledge_erasure_store(loc,req,'browser','inventory');
  ASSERT studio.studio_confirm_knowledge_erasure_store(loc,req,'browser','inventory');
  ASSERT studio.studio_read_knowledge_erasure(loc,'substo',actor,req)->'pending' ? 'restore';
  ASSERT NOT (studio.studio_read_knowledge_erasure(loc,'substo',actor,req)->'pending' ? 'browser');
  job:=(studio.studio_enqueue_job(loc,'studio.knowledge_agent',jsonb_build_object('previousResult',marker),NULL,actor,1)).id;
  PERFORM studio.studio_replay_knowledge_erasure(loc,gen_random_uuid(),'paste',absent,'substo',actor,clock_timestamp(),
    jsonb_build_array(jsonb_build_object('kind','job','address',job)));
  ASSERT (SELECT status='cancelled' AND payload='{}' FROM studio.studio_jobs WHERE id=job);
  BEGIN
    PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,NULL,absent,convert_to(marker,'UTF8'),marker);
    RAISE EXCEPTION 'Replay before original creation lost the fence';
  EXCEPTION WHEN SQLSTATE 'KW010' THEN NULL; END;
  RAISE NOTICE 'Restore replay and restricted per-store acknowledgment passed.';
END $$;
ROLLBACK;
