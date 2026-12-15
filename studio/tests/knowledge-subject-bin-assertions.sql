BEGIN;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS 'SELECT true';

CREATE FUNCTION pg_temp.add_revision(p_location text,p_statement uuid,p_revision bigint,p_version uuid,p_sub uuid,p_quote text,p_fact text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE evidence uuid:=gen_random_uuid(); body bytea:=convert_to(p_quote,'UTF8');
BEGIN
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,reason,original_status,level_state,levels)
    VALUES(p_location,p_statement,p_revision,p_fact,'Synthetic fixture','approved','current',
      studio.studio_validate_revision_reading_levels(p_fact,studio.studio_knowledge_edit_levels(p_fact),ARRAY[evidence],true,ARRAY[evidence]));
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority,relation)
    VALUES(p_location,p_statement,p_revision,evidence,jsonb_build_object('submissionId',p_sub,'sourceRevisionId',p_version,
      'partId',studio.studio_knowledge_paste_part_id(p_version,0),'ordinal',0,'quote',p_quote,'startByte',0,'endByte',octet_length(body)),
      '{"origin":"paste","positionStatus":"verified"}','internal','supports');
  PERFORM studio.studio_knowledge_record_quote_anchor(p_location,p_statement,p_revision,evidence,encode(sha256(body),'hex'));
  RETURN evidence;
END $$;

DO $$
DECLARE
  loc text:='fixture-subject-bin'; other_loc text:='fixture-subject-other'; owner text:='fixture-bin-owner'; member text:='fixture-bin-member';
  subject uuid; sibling uuid; topic uuid; watch uuid; binding uuid; library uuid:=gen_random_uuid();
  create_request uuid:=gen_random_uuid(); job uuid; reservation_id text:='knowledge-website-subject-bin-fixture'; site_generation uuid;
  preview jsonb; stale jsonb; restored boolean; fixture_st uuid; first_statement uuid; old_evidence uuid;
  paste_id uuid:=gen_random_uuid(); paste_version uuid; paste_job uuid:=gen_random_uuid(); answer_job uuid:=gen_random_uuid();
  turn_id uuid:=gen_random_uuid(); queued_job uuid:=gen_random_uuid();
  quote_text text:='Synthetic harbour reading room opens late on Saturdays.';
  change_id uuid:=gen_random_uuid(); slot integer; past_xact xid8;
  frame_object uuid:=gen_random_uuid(); frame_key text; shared_frame uuid:=gen_random_uuid();
  shared_key text; shared_ev uuid; shared_file uuid:=gen_random_uuid();
  private_library uuid:=gen_random_uuid(); private_binding uuid; private_excerpt uuid; private_ev uuid:=gen_random_uuid();
  removed_quote text:='The fictional notice mentions eight lanterns.'; removal_plan jsonb; library_impact jsonb;
  legacy_insight uuid:=gen_random_uuid(); outline uuid:=gen_random_uuid(); foreign_evidence uuid:=gen_random_uuid();
  bad_frame_prefix uuid:=gen_random_uuid(); outline_review uuid:=gen_random_uuid(); outline_job uuid:=gen_random_uuid(); paid_usage uuid:=gen_random_uuid();
BEGIN
  ASSERT current_setting('server_version_num')::integer / 10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  PERFORM studio.studio_create_substo_location(loc,'Synthetic subject Bin',owner);
  PERFORM studio.studio_create_substo_location(other_loc,'Another synthetic Location','fixture-bin-other-owner');
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'member');
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner,create_request,'Example trial subject','product',ARRAY['feature'])->>'topicId')::uuid;
  sibling:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'Separate subject','product',ARRAY['feature'])->>'topicId')::uuid;
  topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner,gen_random_uuid(),subject,subject,'Nested topic')->>'topicId')::uuid;
  watch:=(studio.studio_knowledge_watch_command(loc,'substo',owner,gen_random_uuid(),'create',
    jsonb_build_object('subjectId',subject,'sourceType','web_page','target','{"url":"https://example.test/guide"}'::jsonb,
      'authority','official','cadenceHours',24,'trustAutoApply',false))->>'id')::uuid;
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES(loc,library,'reference','Independent Library record','{}');
  INSERT INTO studio.studio_knowledge_subject_sources(location_id,subject_id,kind,name,library_record_id)
    VALUES(loc,subject,'library_item','Shared Library reference',library) RETURNING id INTO binding;
  INSERT INTO studio.studio_knowledge_subject_sources(location_id,subject_id,kind,name,library_record_id)
    VALUES(loc,sibling,'library_item','Second subject Library reference',library);
  INSERT INTO studio.studio_knowledge_learning_modes(location_id,subject_id,mode,set_by_app,set_by_clerk_user_id)
    VALUES(loc,subject,'ask','substo',owner);
  INSERT INTO studio.studio_knowledge_triage_preferences(location_id,scope_key,subject_id,updated_by)
    VALUES(loc,subject::text,subject,owner),(loc,'location',NULL,owner);

  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_subject_bin','SELECT');
  ASSERT NOT has_function_privilege('authenticated','studio.studio_preview_knowledge_subject_bin(text,text,text,uuid,text)','EXECUTE');
  BEGIN
    PERFORM studio.studio_preview_knowledge_subject_bin(loc,'substo',member,subject,'bin');
    RAISE EXCEPTION 'Member read subject removal counts';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_preview_knowledge_subject_bin(loc,'estio',owner,subject,'bin');
    RAISE EXCEPTION 'Wrong app accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT studio.studio_preview_knowledge_subject_bin(other_loc,'substo','fixture-bin-other-owner',subject,'bin') IS NULL;

  -- An otherwise empty subject can still have a public reservation with an active projection.
  INSERT INTO public."ContentPage"(id,"updatedAt","locationId",slug,title)
    VALUES(reservation_id,now(),loc,'subject-bin-public','Knowledge publication');
  INSERT INTO studio.studio_knowledge_website_pages(location_id,subject_id,page_id)
    VALUES(loc,subject,reservation_id) RETURNING generation INTO site_generation;
  INSERT INTO studio.studio_knowledge_website_versions(page_id,location_id,app,address,slug,title,paragraphs)
    VALUES(reservation_id,loc,'substo','bin.example.test','subject-bin-public','Published synthetic subject',ARRAY['Synthetic text']);
  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
  ASSERT preview->'blockers' = '["publication"]',preview::text;
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='blocked';
  PERFORM studio.studio_withdraw_knowledge_website(loc,'substo',owner,subject,site_generation);

  INSERT INTO studio.studio_knowledge_coding_grants(location_id,subject_id,app,reader,membership_id,id,token_hash,expires_at)
    VALUES(loc,subject,'substo',owner,'fixture-membership',gen_random_uuid(),repeat('c',64),clock_timestamp()+interval '1 hour');
  ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin')->'blockers' = '["grant"]';
  UPDATE studio.studio_knowledge_coding_grants SET revoked_at=clock_timestamp() WHERE (location_id,subject_id)=(loc,subject);

  -- A source in use by another subject must never be detached by our command.
  BEGIN
    INSERT INTO studio.studio_knowledge_excerpts(location_id,subject_id,source_id,content,content_hash)
      VALUES(loc,sibling,binding,'Cross subject evidence fixture',repeat('c',64));
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'forever');
    ASSERT preview->'blockers' ? 'material',preview::text;
    ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'forever',preview->>'stamp')->>'outcome'='blocked';
    ASSERT EXISTS (SELECT FROM studio.studio_knowledge_excerpts WHERE (location_id,subject_id,source_id)=(loc,sibling,binding));
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;

  INSERT INTO studio.studio_jobs(location_id,kind,status,payload,lease_token,lease_owner,lease_expires_at)
    VALUES(loc,'studio.knowledge_agent','running',jsonb_build_object('subjectId',subject),gen_random_uuid(),'fixture-worker',now()+interval '1 minute')
    RETURNING id INTO job;
  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
  ASSERT preview->'blockers' ? 'jobs',preview::text;
  DELETE FROM studio.studio_jobs WHERE id=job;

  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',owner,subject,topic,paste_id,convert_to(quote_text,'UTF8'),quote_text);
  SELECT id INTO STRICT paste_version FROM studio.studio_knowledge_paste_versions WHERE (location_id,submission_id)=(loc,paste_id);
  INSERT INTO studio.studio_jobs(id,location_id,kind,status,payload,finished_at) VALUES
    (paste_job,loc,'studio.knowledge_agent','succeeded',jsonb_build_object('subjectId',subject,'pasteSubmissionId',paste_id),now()),
    (answer_job,loc,'studio.knowledge_agent','succeeded',jsonb_build_object('subjectId',subject,'answerOnly',true),now());
  INSERT INTO studio.studio_jobs(id,location_id,kind,payload) VALUES
    (queued_job,loc,'studio.knowledge_agent',jsonb_build_object('subjectId',subject,'fixtureQueuedLearning',true));
  INSERT INTO studio.studio_knowledge_paste_runs(location_id,submission_id,version_id,job_id,redacted_units)
    VALUES(loc,paste_id,paste_version,paste_job,'[]') ON CONFLICT (location_id,submission_id) DO NOTHING;
  BEGIN
    -- The FK is keyed by job ID alone. The other Location's row must survive.
    INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,
      request,snapshot,job_id,workflow)
      VALUES(other_loc,gen_random_uuid(),'fixture-bin-other-owner','substo','{}','{}',queued_job,'knowledge_extract');
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
    ASSERT preview->'blockers' ? 'external',preview::text;
    ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='blocked';
    ASSERT EXISTS (SELECT FROM studio.studio_idea_reviews WHERE (location_id,job_id)=(other_loc,queued_job));
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  -- The typed paste path can create a synthetic queued job even without an executor.
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp()
    WHERE (location_id,status)=(loc,'queued') AND payload->>'pasteSubmissionId'=paste_id::text;
  INSERT INTO studio.studio_knowledge_run_usage(location_id,job_id,lease_token,device_id,started_at,deadline,token_allowance,elapsed_ms,provider)
    VALUES(loc,answer_job,gen_random_uuid(),gen_random_uuid(),now(),now()+interval '1 minute',100,20,'codex');
  INSERT INTO studio.studio_knowledge_answer_turns(location_id,request_id,app,actor,subject_id,scope,question,job_id,answer)
    VALUES(loc,turn_id,'substo',owner,subject,'subject','When does the reading room open?',answer_job,'{"outcome":"unknown","claims":[]}');
  INSERT INTO studio.studio_knowledge_changes(location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,
    actor_app,actor_clerk_user_id,reason,paste_version_id,paste_ordinal)
    VALUES(loc,change_id,'fixture-pending',gen_random_uuid(),'add','pending',subject,'owner','substo',owner,
      'Pending fictional proposal',paste_version,0);

  FOR slot IN 1..6 LOOP
    fixture_st:=gen_random_uuid();
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
      VALUES(loc,fixture_st,subject,topic,'approved','internal','{}',1);
    PERFORM pg_temp.add_revision(loc,fixture_st,1,paste_version,paste_id,quote_text,'Reading room fact '||slot);
    IF slot=1 THEN
      first_statement:=fixture_st;
      SELECT evidence_id INTO STRICT old_evidence FROM studio.studio_knowledge_statement_evidence WHERE (location_id,statement_id)=(loc,first_statement);
      SELECT created_xact_id INTO STRICT past_xact FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id)=(loc,first_statement);
      PERFORM pg_temp.add_revision(loc,fixture_st,2,paste_version,paste_id,quote_text,'Reading room fact revised');
      UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE (location_id,id)=(loc,fixture_st);
    END IF;
  END LOOP;
  -- Production will have committed these snapshots before a later request bins the subject.
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner,first_statement,1,old_evidence)->>'status'='ok';
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_lexical_heads WHERE (location_id,subject_id,statement_id)=(loc,subject,first_statement));
  frame_key:=loc||'/legacy-knowledge/evidence/'||old_evidence||'/'||repeat('4',64);
  INSERT INTO studio.studio_media_objects(id,location_id,bucket_id,object_key,original_filename)
    VALUES(frame_object,loc,'fixture-media',frame_key,'fictional-frame.png');
  INSERT INTO studio.studio_knowledge_media_links(location_id,ref_kind,ref_id,frame_file,knowledge_source_digest,
    media_source_digest,bucket_id,sha256,byte_size,content_type,object_key,status,media_object_id,
    reserved_by_clerk_user_id,verified_by_clerk_user_id,verified_at)
    VALUES(loc,'evidence',old_evidence,'fictional-frame.png',repeat('1',64),repeat('1',64),'fixture-media',
      repeat('4',64),1,'image/png',frame_key,'verified',frame_object,owner,owner,now());

  -- A second attachment uses a media object referenced by an independent Library file.
  SELECT evidence_id INTO STRICT shared_ev FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no)=(loc,first_statement,2);
  shared_key:=loc||'/legacy-knowledge/evidence/'||shared_ev||'/'||repeat('5',64);
  INSERT INTO studio.studio_media_objects(id,location_id,bucket_id,object_key,original_filename)
    VALUES(shared_frame,loc,'fixture-media',shared_key,'shared-frame.png');
  INSERT INTO studio.studio_legacy_files(location_id,id,record_id,payload,media_object_id)
    VALUES(loc,shared_file,library,'{}',shared_frame);
  INSERT INTO studio.studio_knowledge_media_links(location_id,ref_kind,ref_id,frame_file,knowledge_source_digest,
    media_source_digest,bucket_id,sha256,byte_size,content_type,object_key,status,media_object_id,
    reserved_by_clerk_user_id,verified_by_clerk_user_id,verified_at)
    VALUES(loc,'evidence',shared_ev,'shared-frame.png',repeat('1',64),repeat('1',64),'fixture-media',
      repeat('5',64),1,'image/png',shared_key,'verified',shared_frame,owner,owner,now());

  BEGIN
    -- A valid-shaped link that names different bytes must stop the command.
    UPDATE studio.studio_knowledge_media_links SET bucket_id='unknown-bucket'
      WHERE (location_id,ref_kind,ref_id)=(loc,'evidence',old_evidence);
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
    ASSERT preview->'blockers' ? 'files',preview::text;
    ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='blocked';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    UPDATE studio.studio_knowledge_media_links SET legacy_key_prefix=bad_frame_prefix,
      object_key=bad_frame_prefix||'/legacy-knowledge/evidence/'||old_evidence||'/'||repeat('4',64)
      WHERE (location_id,ref_kind,ref_id)=(loc,'evidence',old_evidence);
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'forever')->'blockers' ? 'files';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;

  BEGIN
    -- Mapped migrated keys are valid. A different Location cannot claim this prefix.
    UPDATE public."Location" SET "studioWorkspaceId"=bad_frame_prefix::text WHERE id=loc;
    UPDATE studio.studio_media_objects SET legacy_key_prefix=bad_frame_prefix,
      object_key=bad_frame_prefix||'/legacy-knowledge/evidence/'||old_evidence||'/'||repeat('4',64)
      WHERE id=frame_object;
    UPDATE studio.studio_knowledge_media_links SET legacy_key_prefix=bad_frame_prefix,
      object_key=bad_frame_prefix||'/legacy-knowledge/evidence/'||old_evidence||'/'||repeat('4',64)
      WHERE (location_id,ref_kind,ref_id)=(loc,'evidence',old_evidence);
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'forever');
    ASSERT preview->'blockers'='[]',preview::text;
    removal_plan:=studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'forever',preview->>'stamp','fixture-media');
    ASSERT removal_plan#>>'{plan,objects,0,legacyPrefix}'=bad_frame_prefix::text,removal_plan::text;
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;

  -- Seed pre-cutover rows, then test archive/restore with the real v2 barrier active.
  CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
  LANGUAGE sql STABLE SET search_path='' AS 'SELECT false';
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority,lens)
    VALUES(loc,legacy_insight,library,topic,'approved','Fictional imported finding','{"origin":"knowledge_base"}','internal','feature');
  INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload)
    VALUES(loc,foreign_evidence,legacy_insight,library,'{"quote":"A saved legacy quote."}');
  INSERT INTO studio.studio_knowledge_outlines(location_id,id,request_id,actor_app,actor_id,source_id,source_version,
    source_snapshot,input_mode,input_id,fingerprint,request,plan)
    VALUES(loc,outline,gen_random_uuid(),'substo',owner,library,1,'{}','record_text',library::text,repeat('b',64),
      jsonb_build_object('subjectId',subject,'authority','internal'),'[]');
  INSERT INTO studio.studio_jobs(id,location_id,kind,status,payload,finished_at)
    VALUES(outline_job,loc,'studio.knowledge_extract','succeeded',jsonb_build_object('reviewId',outline_review),now());
  INSERT INTO studio.studio_idea_reviews(id,location_id,request_id,created_by_clerk_user_id,actor_app,
    request,snapshot,job_id,workflow,result)
    VALUES(outline_review,loc,gen_random_uuid(),owner,'substo','{}',jsonb_build_object('mode','outline','inputId',outline),
      outline_job,'knowledge_extract','{"findings":[]}');
  INSERT INTO studio.studio_knowledge_outline_annotations(location_id,outline_id,node_key,version,value)
    VALUES(loc,outline,'node-fixture',1,'{"value":"fictional"}');

  CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
  LANGUAGE sql STABLE SET search_path='' AS 'SELECT true';

  BEGIN
    INSERT INTO studio.studio_ai_usage(id,location_id,provider,operation,status,reserved_micros,cost_micros,usage_month,settled_at)
      VALUES(paid_usage,loc,'openai','knowledge_extract','settled',100,64,current_date,clock_timestamp());
    INSERT INTO studio.studio_ai_attempts(location_id,job_id,lease_token,job_attempt,worker_id,usage_id,status,operation,idea_review_id,model)
      VALUES(loc,outline_job,gen_random_uuid(),1,'fixture',paid_usage,'succeeded','knowledge_extract',outline_review,'gpt-6-luna');
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
    ASSERT preview->'blockers' ? 'jobs',preview::text;
    ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='blocked';
    ASSERT EXISTS (SELECT FROM studio.studio_ai_usage WHERE id=paid_usage AND cost_micros=64);
    ASSERT EXISTS (SELECT FROM studio.studio_ai_attempts WHERE job_id=outline_job AND usage_id=paid_usage);
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;

  -- This separate original is permanently removed while the subject is outside the live tables.
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
    VALUES(loc,private_library,'reference','Private synthetic notice','{"visibility":"private"}');
  private_binding:=studio.studio_knowledge_ensure_source(loc,subject,'library_item','Private synthetic notice','{}',NULL,private_library);
  private_excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,private_binding,removed_quote,'{"line_start":3}','{}');
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
    VALUES(loc,first_statement,3,removed_quote,studio.studio_validate_revision_reading_levels(removed_quote,
      studio.studio_knowledge_edit_levels(removed_quote),ARRAY[private_ev],true,ARRAY[private_ev]),'Fixture','approved');
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority,relation)
    VALUES(loc,first_statement,3,private_ev,private_excerpt,private_library,jsonb_build_object('quote',removed_quote),'internal','supports');
  PERFORM studio.studio_knowledge_record_quote_anchor(loc,first_statement,3,private_ev,private_excerpt,
      encode(sha256(convert_to(removed_quote,'UTF8')),'hex'),0,octet_length(removed_quote),removed_quote);
  UPDATE studio.studio_knowledge_statements SET head_revision=3 WHERE (location_id,id)=(loc,first_statement);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  BEGIN
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'forever');
    PERFORM studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'forever',preview->>'stamp','unknown-bucket');
    RAISE EXCEPTION 'A mismatched bucket was accepted for immediate purge';
  EXCEPTION WHEN SQLSTATE 'BN004' THEN NULL; END;
  ASSERT EXISTS (SELECT FROM studio.studio_media_objects WHERE id=frame_object);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,subject));

  BEGIN
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'forever');
    ASSERT preview->'blockers'='[]',preview::text;
    removal_plan:=studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'forever',preview->>'stamp','fixture-media');
    ASSERT removal_plan->>'outcome'='purge',removal_plan::text;
    ASSERT removal_plan#>'{plan,objects}'=jsonb_build_array(jsonb_build_object('bucket','fixture-media','key',frame_key));
    ASSERT NOT studio.studio_restore_knowledge_subject_bin(loc,'substo',owner,subject);
    ASSERT NOT studio.studio_subject_bin_finish(loc,subject);
    ASSERT studio.studio_ack_subject_bin_object(loc,subject,'fixture-media',frame_key);
    ASSERT studio.studio_subject_bin_finish(loc,subject);
    ASSERT EXISTS (SELECT FROM studio.studio_legacy_files WHERE (location_id,id,media_object_id)=(loc,shared_file,shared_frame));
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;

  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
  ASSERT preview->'blockers'='[]',preview::text;
  ASSERT preview->'counts' @> '{"topics":1,"sources":3,"watches":1,"statements":6,"revisions":8,"citations":8,"files":1,"sharedFiles":1,"legacyFindings":1,"legacyOutlines":1,"pastes":1,"chats":1,"changes":1}',preview::text;
  ASSERT (preview->>'preservedLibrary')::integer=2;
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'forever',preview->>'stamp')->>'outcome'='stale';
  UPDATE studio.studio_knowledge_topics SET payload=payload||'{"fixtureChange":true}' WHERE (location_id,id)=(loc,topic);
  stale:=studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp');
  ASSERT stale->>'outcome'='stale',stale::text;
  preview:=stale->'preview';
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='ok';
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='unavailable';
  ASSERT studio.studio_list_knowledge_subject_bin(loc,'substo',member)='[]';
  ASSERT studio.studio_list_knowledge_subject_bin(loc,'substo',owner) @> jsonb_build_array(jsonb_build_object('id',subject));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE (location_id,subject_id)=(loc,subject));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_watches WHERE (location_id,id)=(loc,watch));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_statement_heads WHERE (location_id,subject_id)=(loc,subject));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_lexical_heads WHERE (location_id,subject_id)=(loc,subject));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_submissions WHERE (location_id,id)=(loc,paste_id));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE (location_id,id)=(loc,change_id));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_answer_turns WHERE (location_id,request_id)=(loc,turn_id));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id IN (paste_job,queued_job));
  ASSERT EXISTS (SELECT FROM studio.studio_jobs WHERE id=answer_job AND knowledge_subject_binned AND payload='{}' AND result IS NULL);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_run_usage WHERE (location_id,job_id)=(loc,answer_job) AND elapsed_ms=20);
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner,first_statement,1,old_evidence)->>'status'='unavailable';
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,sibling));
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(loc,library));
  BEGIN
    INSERT INTO studio.studio_jobs(location_id,kind,payload) VALUES(loc,'studio.knowledge_agent',jsonb_build_object('subjectId',subject));
    RAISE EXCEPTION 'Late job accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM studio.studio_create_knowledge_subject(loc,'substo',owner,create_request,'Example trial subject','product',ARRAY['feature']);
    RAISE EXCEPTION 'Replaying creation resurrected the subject';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM studio.studio_restore_knowledge_subject_bin(loc,'substo',member,subject);
    RAISE EXCEPTION 'Member restored subject';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_media_links WHERE (location_id,ref_id)=(loc,old_evidence));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_media_objects WHERE id=frame_object);
  ASSERT EXISTS (SELECT FROM studio.studio_media_objects WHERE id=shared_frame);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_insights WHERE (location_id,id)=(loc,legacy_insight));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_outlines WHERE (location_id,id)=(loc,outline));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_idea_reviews WHERE (location_id,id)=(loc,outline_review));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=outline_job);
  BEGIN
    INSERT INTO studio.studio_media_objects(id,location_id,bucket_id,object_key,original_filename)
      VALUES(frame_object,loc,'fixture-media',frame_key,'late-frame.png');
    RAISE EXCEPTION 'A binned file address was reassigned';
  EXCEPTION WHEN SQLSTATE 'KW010' THEN NULL; END;
  library_impact:=studio.studio_library_delete_preview(loc,'substo',owner,private_library);
  ASSERT studio.studio_library_delete_checked(loc,'substo',owner,private_library,
    library_impact->>'impactVersion','{}',true,true)->>'outcome'='ok';
  ASSERT studio.studio_bin_finish_claimed_purge(loc,'library',private_library);

  -- A different subject can register a replacement while the original is gone.
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
    VALUES(loc,gen_random_uuid(),'reference','Private synthetic notice','{"independent":true}');
  restored:=studio.studio_restore_knowledge_subject_bin(loc,'substo',owner,subject);
  ASSERT restored;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_insights WHERE (location_id,id)=(loc,legacy_insight));
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_outline_annotations WHERE (location_id,outline_id)=(loc,outline));
  ASSERT EXISTS (SELECT FROM studio.studio_idea_reviews WHERE (location_id,id,job_id)=(loc,outline_review,outline_job));
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_media_links WHERE (location_id,ref_id,media_object_id)=(loc,old_evidence,frame_object));
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,id,original_library_id)=(loc,private_binding,private_library)
    AND library_record_id IS NULL AND NOT enabled AND retired_at IS NOT NULL), 'binding: '||coalesce((SELECT to_jsonb(b)::text
      FROM studio.studio_knowledge_subject_sources b WHERE (b.location_id,b.id)=(loc,private_binding)),'missing');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(loc,private_excerpt)), 'removed original excerpt was restored';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner,first_statement,3,private_ev)
    @> jsonb_build_object('quote',removed_quote,'source','{"removed":true,"originalSaved":false}'::jsonb);
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',member,first_statement,3,private_ev)->>'status'='unavailable';
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE location_id=loc AND payload @> '{"independent":true}');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(loc,private_library));

  ASSERT (SELECT status FROM studio.studio_jobs WHERE id=queued_job)='cancelled';
  ASSERT EXISTS (SELECT FROM studio.studio_jobs WHERE id=answer_job AND NOT knowledge_subject_binned
    AND payload->>'subjectId'=subject::text);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_heads WHERE (location_id,subject_id)=(loc,subject))=6;
  ASSERT (SELECT created_xact_id FROM studio.studio_knowledge_statement_revisions
    WHERE (location_id,statement_id,revision_no)=(loc,first_statement,1))=past_xact;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner,first_statement,1,old_evidence)->>'status'='ok';
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE (location_id,id,status)=(loc,change_id,'pending'));
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_answer_turns WHERE (location_id,request_id)=(loc,turn_id) AND answer IS NOT NULL);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE (location_id,id,subject_id)=(loc,topic,subject) AND payload->>'fixtureChange'='true');
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_watches WHERE (location_id,id)=(loc,watch) AND NOT enabled);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,id,library_record_id)=(loc,binding,library));
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='stale';
  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='ok';
  ASSERT studio.studio_expire_knowledge_subject_bin(clock_timestamp(),50)=0;
  UPDATE studio.studio_knowledge_subject_bin SET deleted_at=clock_timestamp()-interval '31 days' WHERE (location_id,subject_id)=(loc,subject);
  ASSERT NOT studio.studio_restore_knowledge_subject_bin(loc,'substo',owner,subject);
  ASSERT studio.studio_expire_knowledge_subject_bin(clock_timestamp()-interval '30 days',50)=0;
  ASSERT studio.studio_subject_bin_purge_candidates(clock_timestamp()-interval '30 days',50)
    @> jsonb_build_array(jsonb_build_object('id',subject));
  BEGIN
    PERFORM studio.studio_claim_expired_subject_bin(loc,subject,clock_timestamp()-interval '30 days','unknown-bucket');
    RAISE EXCEPTION 'Unexpected bucket was accepted';
  EXCEPTION WHEN SQLSTATE 'BN004' THEN NULL; END;
  removal_plan:=studio.studio_claim_expired_subject_bin(loc,subject,clock_timestamp()-interval '30 days','fixture-media');
  ASSERT removal_plan->'objects'=jsonb_build_array(jsonb_build_object('bucket','fixture-media','key',frame_key)),removal_plan::text;
  ASSERT NOT studio.studio_subject_bin_finish(loc,subject);
  ASSERT NOT studio.studio_ack_subject_bin_object(loc,subject,'fixture-media',shared_key);
  ASSERT studio.studio_ack_subject_bin_object(loc,subject,'fixture-media',frame_key);
  ASSERT studio.studio_claim_expired_subject_bin(loc,subject,clock_timestamp()-interval '30 days','fixture-media')->'objects'='[]';
  ASSERT studio.studio_subject_bin_finish(loc,subject);
  ASSERT EXISTS (SELECT FROM studio.studio_media_objects WHERE id=shared_frame);
  BEGIN
    INSERT INTO studio.studio_media_objects(id,location_id,bucket_id,object_key,original_filename)
      VALUES(frame_object,loc,'fixture-media',frame_key,'reused-frame.png');
    RAISE EXCEPTION 'Purged asset address was reassigned';
  EXCEPTION WHEN SQLSTATE 'KW010' THEN NULL; END;

  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(loc,subject));
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_run_usage WHERE (location_id,job_id)=(loc,answer_job) AND elapsed_ms=20);

  subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'Manual permanence trial','product',ARRAY['feature'])->>'topicId')::uuid;
  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin');
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin',preview->>'stamp')->>'outcome'='ok';
  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',owner,subject,'bin_forever');
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',owner,subject,'bin_forever',preview->>'stamp')->>'outcome'='ok';
  ASSERT NOT studio.studio_restore_knowledge_subject_bin(loc,'substo',owner,subject);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_website_versions WHERE page_id=reservation_id AND NOT active);
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(loc,library));
END $$;

ROLLBACK;
