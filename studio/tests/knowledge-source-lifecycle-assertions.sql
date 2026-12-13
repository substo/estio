BEGIN;
DO $$
DECLARE
  loc text:='fixture-lifecycle'; actor text:='fixture-lifecycle-owner'; member text:='fixture-lifecycle-member';
  source_subject uuid; shared_subject uuid; watch uuid; binding uuid; shared_binding uuid; private_binding uuid;
  library_id uuid:=gen_random_uuid(); manual_library_id uuid:=gen_random_uuid(); excerpt uuid; shared_excerpt uuid; watch_excerpt uuid;
  st uuid:=gen_random_uuid(); shared_st uuid:=gen_random_uuid(); private_st uuid:=gen_random_uuid();
  ev uuid:=gen_random_uuid(); shared_ev uuid:=gen_random_uuid(); private_ev uuid:=gen_random_uuid();
  request uuid:=gen_random_uuid(); lease uuid:=gen_random_uuid(); job uuid; turn uuid:=gen_random_uuid(); answer_job uuid;
  body text:='Twelve lanterns. An uncited fixture paragraph.';
  quote text:='Twelve lanterns.'; hash text:=encode(sha256(convert_to(body,'UTF8')),'hex');
  preview jsonb; out jsonb; reopened jsonb; library_impact jsonb; stamp text; now_at timestamptz;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Source lifecycle fixtures',actor);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'member');
  source_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Lantern loans','product',ARRAY['feature'])->>'topicId')::uuid;
  shared_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Reading room','product',ARRAY['feature'])->>'topicId')::uuid;
  watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',
    jsonb_build_object('subjectId',source_subject,'sourceType','web_page','cadenceHours',24,'authority','expert',
      'target','{"url":"https://example.test/lanterns"}'::jsonb))->>'id')::uuid;
  SELECT id INTO STRICT binding FROM studio.studio_knowledge_subject_sources WHERE (location_id,watch_id)=(loc,watch);
  watch_excerpt:=studio.studio_knowledge_save_excerpt(loc,source_subject,binding,'Public source notes. Full uncited fixture.',
    '{"ordinal":2}','{}');
  PERFORM studio.studio_save_record(loc,library_id,'reference','Lending notice',
    jsonb_build_object('description',body,'knowledgeWatch',jsonb_build_object('id',watch)),0,actor);
  PERFORM studio.studio_save_record(loc,manual_library_id,'reference','Independent notice',
    jsonb_build_object('description',body,'visibility','restricted'),0,actor);
  shared_binding:=studio.studio_knowledge_ensure_source(loc,shared_subject,'library_item','Lending notice','{}',NULL,library_id);
  shared_excerpt:=studio.studio_knowledge_save_excerpt(loc,shared_subject,shared_binding,body,'{"line_start":4}','{}');
  private_binding:=studio.studio_knowledge_ensure_source(loc,source_subject,'library_item','Independent notice','{}',NULL,manual_library_id);
  excerpt:=studio.studio_knowledge_save_excerpt(loc,source_subject,private_binding,body,'{"line_start":3}','{}');

  SET CONSTRAINTS ALL DEFERRED;
  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision)
    VALUES(loc,st,source_subject,source_subject,'approved','internal',1),
      (loc,shared_st,shared_subject,shared_subject,'approved','internal',1),
      (loc,private_st,source_subject,source_subject,'approved','internal',1);
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
    VALUES(loc,st,1,'Public source notes.',studio.studio_validate_revision_reading_levels('Public source notes.',
      studio.studio_knowledge_edit_levels('Public source notes.'),ARRAY[ev],true,ARRAY[ev]),'Initial','approved'),
      (loc,shared_st,1,quote,studio.studio_validate_revision_reading_levels(quote,
      studio.studio_knowledge_edit_levels(quote),ARRAY[shared_ev],true,ARRAY[shared_ev]),'Initial','approved'),
      (loc,private_st,1,quote,studio.studio_validate_revision_reading_levels(quote,
      studio.studio_knowledge_edit_levels(quote),ARRAY[private_ev],true,ARRAY[private_ev]),'Initial','approved');
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority,relation)
    VALUES(loc,st,1,ev,watch_excerpt,watch_excerpt,'{"quote":"Public source notes."}','internal','supports'),
      (loc,shared_st,1,shared_ev,shared_excerpt,library_id,jsonb_build_object('quote',quote),'internal','supports'),
      (loc,private_st,1,private_ev,excerpt,manual_library_id,jsonb_build_object('quote',quote),'internal','supports');
  PERFORM studio.studio_knowledge_record_quote_anchor(loc,private_st,1,private_ev,excerpt,hash,0,octet_length(quote),quote);
  SET CONSTRAINTS ALL IMMEDIATE;

  UPDATE studio.studio_knowledge_watches SET target=target||jsonb_build_object('_watch',
    (target->'_watch')||jsonb_build_object('token',lease,'leaseUntil',clock_timestamp()+interval '10 minutes'))
    WHERE (location_id,id)=(loc,watch);
  job:=(studio.studio_enqueue_job(loc,'studio.knowledge_agent',jsonb_build_object('subjectId',source_subject),
    'fixture-source-lifecycle-intake',actor,1)).id;
  INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
    VALUES(loc,gen_random_uuid(),watch_excerpt,1,hash,job);

  preview:=studio.studio_knowledge_watch_impact(loc,'substo',actor,source_subject,watch);
  ASSERT preview @> '{"libraryItems":1,"statements":2,"citations":2,"soleSupport":2,"subjects":2,"activeJobs":1}',preview::text;
  BEGIN
    PERFORM studio.studio_knowledge_watch_impact(loc,'substo',member,source_subject,watch);
    RAISE EXCEPTION 'ordinary member managed watch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT studio.studio_knowledge_watch_impact(loc,'substo',actor,shared_subject,watch) IS NULL;

  UPDATE studio.studio_knowledge_watches SET cadence_hours=6 WHERE (location_id,id)=(loc,watch);
  out:=studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,request,'off',preview->>'stamp');
  ASSERT out->>'outcome'='stale' AND (SELECT enabled FROM studio.studio_knowledge_watches WHERE (location_id,id)=(loc,watch));
  stamp:=out#>>'{impact,stamp}';
  out:=studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,request,'off',stamp);
  ASSERT out->>'outcome'='ok';
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,request,'off',stamp)=out;
  ASSERT (SELECT status='cancelled' AND lease_token IS NULL FROM studio.studio_jobs WHERE id=job);
  ASSERT (studio.studio_lock_knowledge_watch(loc,watch,lease,NULL)).id IS NULL;

  preview:=studio.studio_knowledge_watch_impact(loc,'substo',actor,source_subject,watch);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,gen_random_uuid(),
    'detach',preview->>'stamp')->>'outcome'='ok';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',member,shared_st,1,shared_ev)->>'quote'=quote;
  preview:=studio.studio_knowledge_watch_impact(loc,'substo',actor,source_subject,watch);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,gen_random_uuid(),
    'reattach',preview->>'stamp')->>'outcome'='ok';
  preview:=studio.studio_knowledge_watch_impact(loc,'substo',actor,source_subject,watch);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,gen_random_uuid(),
    'on',preview->>'stamp')->>'enabled'='true';
  ASSERT (studio.studio_lock_knowledge_watch(loc,watch,lease,NULL)).id IS NULL;

  preview:=studio.studio_knowledge_watch_impact(loc,'substo',actor,source_subject,watch);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,gen_random_uuid(),
    'bin',preview->>'stamp')->>'outcome'='ok';
  ASSERT studio.studio_list_bin(loc,'substo',actor) @> jsonb_build_array(jsonb_build_object('kind','knowledge_source','id',binding));
  ASSERT studio.studio_restore_bin_item(loc,'substo',actor,'knowledge_source',binding);
  ASSERT studio.studio_restore_bin_item(loc,'substo',actor,'knowledge_source',binding);
  ASSERT (SELECT enabled FROM studio.studio_knowledge_watches WHERE (location_id,id)=(loc,watch));
  preview:=studio.studio_knowledge_watch_impact(loc,'substo',actor,source_subject,watch);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,source_subject,watch,gen_random_uuid(),
    'bin',preview->>'stamp')->>'outcome'='ok';
  ASSERT NOT studio.studio_expire_knowledge_source(loc,binding,clock_timestamp()-interval '30 days');
  UPDATE studio.studio_knowledge_subject_sources SET binned_at=clock_timestamp()-interval '31 days' WHERE (location_id,id)=(loc,binding);
  ASSERT studio.studio_bin_purge_candidates(clock_timestamp()-interval '30 days',100)
    @> jsonb_build_array(jsonb_build_object('kind','knowledge_source','id',binding));
  ASSERT studio.studio_expire_knowledge_source(loc,binding,clock_timestamp()-interval '30 days');
  ASSERT studio.studio_expire_knowledge_source(loc,binding,clock_timestamp()-interval '30 days');
  ASSERT NOT studio.studio_restore_bin_item(loc,'substo',actor,'knowledge_source',binding);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(loc,watch_excerpt));
  reopened:=studio.studio_knowledge_resolve_evidence(loc,'substo',member,st,1,ev);
  ASSERT reopened @> '{"quote":"Public source notes.","fromSnapshot":true,"source":{"removed":true,"originalSaved":false}}',reopened::text;
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(loc,library_id) AND deleted_at IS NULL);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(loc,shared_excerpt));

  answer_job:=(studio.studio_enqueue_job(loc,'studio.knowledge_agent','{}','fixture-old-answer',actor,1)).id;
  INSERT INTO studio.studio_knowledge_answer_turns(location_id,request_id,app,actor,subject_id,scope,question,job_id,answer)
    VALUES(loc,turn,'substo',actor,source_subject,'subject','How many lanterns?',answer_job,
      jsonb_build_object('outcome','known','claims',jsonb_build_array(jsonb_build_object(
        'statementId',private_st,'revision',1,'evidenceId',private_ev,'text',quote))));
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp() WHERE id=answer_job;
  BEGIN
    PERFORM studio.studio_library_delete_preview(loc,'substo',member,manual_library_id);
    RAISE EXCEPTION 'ordinary member saw restricted original preview';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  library_impact:=studio.studio_library_delete_preview(loc,'substo',actor,manual_library_id);
  ASSERT library_impact->'impact' @> '{"libraryItems":1,"statements":1,"citations":1,"soleSupport":1}';
  UPDATE studio.studio_records SET title='Independent notice, revised' WHERE (location_id,id)=(loc,manual_library_id);
  out:=studio.studio_library_delete_checked(loc,'substo',actor,manual_library_id,library_impact->>'impactVersion','{}',true,true);
  ASSERT out->>'outcome'='stale';
  out:=studio.studio_library_delete_checked(loc,'substo',actor,manual_library_id,out#>>'{preview,impactVersion}','{}',true,true);
  ASSERT out->>'outcome'='ok' AND out#>>'{plan,kind}'='library',out::text;
  ASSERT studio.studio_ack_library_bin_object(loc,manual_library_id,repeat('a',64));
  now_at:=clock_timestamp();
  ASSERT studio.studio_bin_claim_purge(loc,'library',manual_library_id,now_at)->'removedObjectDigests' ? repeat('a',64);
  ASSERT studio.studio_bin_finish_claimed_purge(loc,'library',manual_library_id);
  ASSERT NOT studio.studio_bin_finish_claimed_purge(loc,'library',manual_library_id);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(loc,manual_library_id));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(loc,excerpt));
  DELETE FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(loc,private_binding);

  reopened:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,private_st,1,private_ev);
  ASSERT reopened @> jsonb_build_object('quote',quote,'positionStatus','verified_text','fingerprint',hash,
    'position','{"line_start":3}'::jsonb,'source','{"removed":true,"originalSaved":false,"name":"Independent notice"}'::jsonb),reopened::text;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',member,private_st,1,private_ev)='{"status":"unavailable"}';
  ASSERT studio.studio_read_knowledge_answers(loc,'substo',actor,source_subject)#>>'{0,claims,0,text}'=quote;
  SET CONSTRAINTS ALL DEFERRED;
  PERFORM studio.studio_knowledge_append_revision(loc,private_st,quote,
    (SELECT levels FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id,revision_no)=(loc,private_st,1)),
    'current','Fixture carry','approved','substo',actor);
  PERFORM studio.studio_knowledge_carry_evidence(loc,private_st,1,private_st,2);
  SET CONSTRAINTS ALL IMMEDIATE;
  reopened:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,private_st,2,private_ev);
  ASSERT reopened @> jsonb_build_object('quote',quote,'position','{"line_start":3}'::jsonb),reopened::text;

  ASSERT NOT has_function_privilege('service_role','studio.studio_retain_knowledge_source_quotes(text,uuid[],uuid[])','EXECUTE');
END $$;
ROLLBACK;
