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
  loc text:='fixture-paste-lifecycle'; actor text:='fixture-paste-owner'; member text:='fixture-paste-member';
  other_loc text:='fixture-paste-other'; stranger text:='fixture-paste-stranger';
  subj uuid; other_subj uuid; foreign_subj uuid;
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); storage_only uuid:=gen_random_uuid();
  va uuid; vb uuid; vc uuid; binding uuid; pending uuid:=gen_random_uuid(); q text:='Loan lasts twelve days.';
  body text:=q||' Extra original words.'; distinct_text text:='The desk has a lantern.';
  revised text:='Loan lasts sixteen days.';
  sole uuid:=gen_random_uuid(); shared uuid:=gen_random_uuid(); surviving uuid:=gen_random_uuid();
  a_ev uuid:=gen_random_uuid(); shared_a uuid:=gen_random_uuid(); shared_b uuid:=gen_random_uuid(); c_ev uuid:=gen_random_uuid();
  applied_answer uuid:=gen_random_uuid(); answer_job uuid;
  req uuid; preview jsonb; out jsonb; saved jsonb; prior jsonb; view_after jsonb;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Paste lifecycle fixture',actor);
  PERFORM studio.studio_create_substo_location(other_loc,'Separate paste fixture',stranger);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'member');
  subj:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Loans','product',ARRAY['feature'])->>'topicId')::uuid;
  other_subj:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Other subject','product',ARRAY['feature'])->>'topicId')::uuid;
  foreign_subj:=(studio.studio_create_knowledge_subject(other_loc,'substo',stranger,gen_random_uuid(),'Other Location','product',ARRAY['feature'])->>'topicId')::uuid;
  binding:=studio.studio_knowledge_ensure_source(loc,subj,'pasted_notes','Pasted notes');
  ASSERT studio.studio_knowledge_ensure_source(loc,subj,'pasted_notes','Pasted notes')=binding;
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,a,convert_to(body,'UTF8'),body)=a;
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,b,convert_to(body,'UTF8'),body)=b;
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,c,convert_to(distinct_text,'UTF8'),distinct_text)=c;
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,storage_only,convert_to(body,'UTF8'))=storage_only;
  ASSERT studio.studio_queue_knowledge_intake(other_loc,'substo',stranger,foreign_subj,NULL,a,convert_to('Unrelated text','UTF8'),'Unrelated text')=a;
  SELECT id INTO STRICT va FROM studio.studio_knowledge_paste_versions WHERE (location_id,submission_id)=(loc,a);
  SELECT id INTO STRICT vb FROM studio.studio_knowledge_paste_versions WHERE (location_id,submission_id)=(loc,b);
  SELECT id INTO STRICT vc FROM studio.studio_knowledge_paste_versions WHERE (location_id,submission_id)=(loc,c);
  ASSERT va<>vb AND (SELECT count(DISTINCT sha256) FROM studio.studio_knowledge_paste_versions WHERE location_id=loc)=2;
  ASSERT jsonb_array_length(studio.studio_list_knowledge_pastes(loc,'substo',actor,subj))=4;
  ASSERT studio.studio_list_knowledge_pastes(loc,'substo',member,subj)='[]';
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,a,0)->>'text'=body;
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,storage_only,0)
    @> jsonb_build_object('text',body,'maskOnRead',true);
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',member,subj,a,0) IS NULL;
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,other_subj,a,0) IS NULL;
  ASSERT studio.studio_read_knowledge_paste(other_loc,'substo',stranger,foreign_subj,a,0)->>'text'='Unrelated text';
  ASSERT studio.studio_knowledge_paste_preview(loc,'substo',actor,other_subj,a) IS NULL;
  BEGIN
    PERFORM studio.studio_knowledge_paste_preview(loc,'substo',member,subj,a);
    RAISE EXCEPTION 'Member obtained paste deletion preview';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision)
  VALUES (loc,sole,subj,subj,'approved','internal',1),(loc,shared,subj,subj,'approved','internal',1),
    (loc,surviving,subj,subj,'approved','internal',1);
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
  VALUES (loc,sole,1,q,pg_temp.levels(q,a_ev),'Initial','approved'),
    (loc,shared,1,q,pg_temp.levels(q,shared_a),'Initial','approved'),
    (loc,surviving,1,distinct_text,pg_temp.levels(distinct_text,c_ev),'Initial','approved');
  PERFORM pg_temp.paste_evidence(loc,sole,1,a_ev,a,q);
  PERFORM pg_temp.paste_evidence(loc,shared,1,shared_a,a,q);
  PERFORM pg_temp.paste_evidence(loc,shared,1,shared_b,b,q);
  PERFORM pg_temp.paste_evidence(loc,surviving,1,c_ev,c,distinct_text);
  PERFORM studio.studio_knowledge_append_revision(loc,shared,revised,pg_temp.levels(revised,shared_a),
    'current','New fixture version','approved','substo',actor);
  PERFORM studio.studio_knowledge_carry_evidence(loc,shared,1,shared,2);
  UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE (location_id,id)=(loc,shared);
  INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
    actor_clerk_user_id,receipt,paste_version_id,paste_ordinal)
    VALUES(loc,pending::text,gen_random_uuid(),'add','pending',subj,'auto','substo',actor,'{}',va,0);

  answer_job:=(studio.studio_enqueue_job(loc,'studio.knowledge_agent','{}','fixture-paste-old-answer',actor,1)).id;
  INSERT INTO studio.studio_knowledge_answer_turns(location_id,request_id,app,actor,subject_id,scope,question,job_id,answer)
  VALUES(loc,applied_answer,'substo',actor,subj,'subject','How long is the loan?',answer_job,
    jsonb_build_object('outcome','known','claims',jsonb_build_array(jsonb_build_object(
      'statementId',shared,'revision',1,'evidenceId',shared_a,'text',q))));
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp() WHERE id=answer_job;
  SET CONSTRAINTS ALL IMMEDIATE;
  prior:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,shared,1,shared_a);
  ASSERT prior @> jsonb_build_object('quote',q,'historical',true,'source',jsonb_build_object('pasteId',a,'removed',false)),prior::text;
  ASSERT prior->>'capturedAt' IS NOT NULL AND prior->>'fingerprint' IS NOT NULL;
  ASSERT studio.studio_knowledge_resolve_evidence(other_loc,'substo',stranger,shared,1,shared_a)='{"status":"unavailable"}';

  preview:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subj,a);
  ASSERT preview @> '{"libraryItems":0,"statements":2,"citations":3,"soleSupport":1,"activeJobs":1,"pendingChanges":1}',preview::text;
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'detach',preview->>'stamp',gen_random_uuid(),true)->>'outcome'='ok';
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,a,0) IS NULL;
  preview:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subj,a);
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'reattach',preview->>'stamp',gen_random_uuid(),true)->>'outcome'='ok';
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,a,0)->>'text'=body;

  req:=gen_random_uuid();
  preview:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subj,a);
  out:=studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'bin',preview->>'stamp',req,true);
  ASSERT out->>'outcome'='ok';
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'bin',preview->>'stamp',req,true)=out;
  ASSERT studio.studio_list_bin(loc,'substo',actor) @> jsonb_build_array(jsonb_build_object('kind','knowledge_paste','id',a));
  ASSERT studio.studio_list_bin(loc,'substo',member)='[]';
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,a,0) IS NULL;
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,b,0)->>'text'=body;
  ASSERT NOT studio.studio_expire_knowledge_paste(loc,a,clock_timestamp()-interval '30 days');
  ASSERT studio.studio_restore_bin_item(loc,'substo',actor,'knowledge_paste',a);
  ASSERT studio.studio_restore_bin_item(loc,'substo',actor,'knowledge_paste',a);
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,a,0)->>'text'=body;
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'forever',preview->>'stamp',gen_random_uuid(),false)->>'outcome'='stale';

  req:=gen_random_uuid();
  SET CONSTRAINTS ALL DEFERRED;
  preview:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subj,a);
  out:=studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'forever',preview->>'stamp',req,false);
  ASSERT out->>'outcome'='ok',out::text;
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,a,'forever',preview->>'stamp',req,false)=out;
  ASSERT NOT studio.studio_restore_bin_item(loc,'substo',actor,'knowledge_paste',a);
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,a,convert_to(body,'UTF8'),body)=a;
  ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=loc AND payload->>'pasteSubmissionId'=a::text)=1;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_units WHERE (location_id,version_id)=(loc,va));
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_paste_versions WHERE (location_id,submission_id,id)=(loc,a,va));
  ASSERT (SELECT status='dismissed' AND receipt IS NULL FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=pending::text);
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,a,0) IS NULL;
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,b,0)->>'text'=body;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(loc,binding) AND enabled);
  ASSERT studio.studio_read_knowledge_paste(other_loc,'substo',stranger,foreign_subj,a,0)->>'text'='Unrelated text';
  ASSERT (SELECT status='rejected' FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,sole));
  ASSERT (SELECT status='approved' AND statement=revised FROM studio.studio_knowledge_statement_heads WHERE (location_id,id)=(loc,shared));
  ASSERT studio.studio_read_knowledge_answers(loc,'substo',actor,subj)#>>'{0,claims,0,text}'=q;

  SET CONSTRAINTS ALL IMMEDIATE;
  view_after:=studio.studio_knowledge_resolve_evidence(loc,'substo',member,shared,1,shared_a);
  ASSERT view_after @> '{"fromSnapshot":true,"source":{"removed":true,"originalSaved":false,"name":"Pasted text"}}',view_after::text;
  ASSERT (view_after->'quote',view_after->'capturedAt',view_after->'fingerprint',view_after->'position',view_after->'byteRange')
    =(prior->'quote',prior->'capturedAt',prior->'fingerprint',prior->'position',prior->'byteRange');
  SET CONSTRAINTS ALL DEFERRED;
  PERFORM studio.studio_knowledge_append_revision(loc,shared,revised,pg_temp.levels(revised,shared_a),
    'current','Carry after delete','approved','substo',actor);
  PERFORM studio.studio_knowledge_carry_evidence(loc,shared,2,shared,3);
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,shared,3,shared_a)->>'quote'=q;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,shared,3,shared_b)#>>'{source,pasteId}'=b::text;

  preview:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subj,c);
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,c,'bin',preview->>'stamp',gen_random_uuid(),true)->>'outcome'='ok';
  UPDATE studio.studio_knowledge_paste_submissions SET binned_at=clock_timestamp()-interval '31 days',lifecycle_version=lifecycle_version+1
    WHERE (location_id,id)=(loc,c);
  ASSERT studio.studio_bin_purge_candidates(clock_timestamp()-interval '30 days',100)
    @> jsonb_build_array(jsonb_build_object('kind','knowledge_paste','id',c,'locationId',loc));
  ASSERT studio.studio_bin_paste_purge_candidates(clock_timestamp()-interval '30 days',100)
    @> jsonb_build_array(jsonb_build_object('kind','knowledge_paste','id',c,'locationId',loc));
  ASSERT studio.studio_expire_knowledge_paste(loc,c,clock_timestamp()-interval '30 days');
  ASSERT studio.studio_expire_knowledge_paste(loc,c,clock_timestamp()-interval '30 days');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_units WHERE (location_id,version_id)=(loc,vc));
  ASSERT (SELECT status='approved' FROM studio.studio_knowledge_statement_heads WHERE (location_id,id)=(loc,surviving));
  saved:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,surviving,1,c_ev);
  ASSERT saved->>'quote'=distinct_text AND saved#>>'{source,removed}'='true';

  preview:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subj,storage_only);
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subj,storage_only,'forever',preview->>'stamp',gen_random_uuid(),true)->>'outcome'='ok';
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subj,NULL,storage_only,convert_to(body,'UTF8'),body)=storage_only;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_runs WHERE (location_id,submission_id)=(loc,storage_only));
  ASSERT studio.studio_read_knowledge_paste(loc,'substo',actor,subj,b,0)->>'text'=body;
  RAISE NOTICE 'Paste lifecycle, preview parity, retained answer, and isolation passed.';
END $$;
ROLLBACK;
