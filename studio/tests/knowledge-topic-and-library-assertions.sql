BEGIN;
DO $$
DECLARE
  loc text:='fixture-knowledge-controls'; owner text:='fixture-controls-owner'; member text:='fixture-controls-member';
  root uuid; other uuid; leaf uuid; hidden_child uuid; creation uuid:=gen_random_uuid(); record_id uuid:=gen_random_uuid();
  first_link uuid; second_link uuid; watch_link uuid:=gen_random_uuid(); first_job uuid:=gen_random_uuid();
  second_job uuid:=gen_random_uuid(); watched_job uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); evidence uuid:=gen_random_uuid();
  preview jsonb; quote_text text:='The Library has fictional reading rooms.';
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Synthetic Knowledge controls',owner);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'member');
  root:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'Fictional subject','product',ARRAY['feature'])->>'topicId')::uuid;
  other:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'A separate subject','product',ARRAY['feature'])->>'topicId')::uuid;
  leaf:=(studio.studio_create_knowledge_topic(loc,'substo',owner,creation,root,root,'Unassigned topic')->>'topicId')::uuid;
  ASSERT studio.studio_preview_knowledge_empty_topic(loc,'substo',owner,root,root) IS NULL;
  ASSERT studio.studio_preview_knowledge_empty_topic(loc,'substo',owner,other,leaf) IS NULL;
  BEGIN
    PERFORM studio.studio_preview_knowledge_empty_topic(loc,'substo',member,root,leaf);
    RAISE EXCEPTION 'Member opened the removal preview';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  preview:=studio.studio_preview_knowledge_empty_topic(loc,'substo',owner,root,leaf);
  ASSERT NOT (preview->>'blocked')::boolean;
  BEGIN
    hidden_child:=(studio.studio_create_knowledge_topic(loc,'substo',owner,gen_random_uuid(),root,leaf,'Private child')->>'topicId')::uuid;
    UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,hidden_child);
    ASSERT studio.studio_remove_knowledge_empty_topic(loc,'substo',owner,root,leaf,preview->>'stamp')->>'outcome'='stale';
    ASSERT (studio.studio_preview_knowledge_empty_topic(loc,'substo',owner,root,leaf)->>'blocked')::boolean;
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  ASSERT studio.studio_remove_knowledge_empty_topic(loc,'substo',owner,root,leaf,preview->>'stamp')->>'outcome'='ok';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,leaf));
  ASSERT studio.studio_remove_knowledge_empty_topic(loc,'substo',owner,root,leaf,preview->>'stamp')->>'outcome'='unavailable';
  BEGIN
    PERFORM studio.studio_create_knowledge_topic(loc,'substo',owner,creation,root,root,'Unassigned topic');
    RAISE EXCEPTION 'Stale topic creation replayed';
  EXCEPTION WHEN no_data_found THEN NULL; END;

  INSERT INTO studio.studio_records(location_id,id,title,kind,payload) VALUES(loc,record_id,'Shared Library item','reference','{}');
  first_link:=studio.studio_knowledge_ensure_source(loc,root,'library_item','Shared Library item','{}',NULL,record_id);
  second_link:=studio.studio_knowledge_ensure_source(loc,other,'library_item','Shared Library item','{}',NULL,record_id);
  INSERT INTO studio.studio_jobs(id,location_id,kind,payload) VALUES
    (first_job,loc,'studio.knowledge_agent',jsonb_build_object('subjectId',root)),
    (second_job,loc,'studio.knowledge_agent',jsonb_build_object('subjectId',other)),
    (watched_job,loc,'studio.knowledge_agent',jsonb_build_object('subjectId',root));
  INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id,source_item)
    VALUES(loc,gen_random_uuid(),record_id,1,repeat('c',64),first_job,jsonb_build_object('bindingId',first_link)),
          (loc,gen_random_uuid(),record_id,1,repeat('c',64),second_job,jsonb_build_object('bindingId',second_link)),
          (loc,gen_random_uuid(),record_id,1,repeat('c',64),watched_job,jsonb_build_object('bindingId',watch_link));
  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
    VALUES(loc,st,root,root,'approved','internal','{}',1);
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,reason,original_status,level_state,levels)
    VALUES(loc,st,1,quote_text,'Synthetic fixture','approved','current',
      studio.studio_validate_revision_reading_levels(quote_text,studio.studio_knowledge_edit_levels(quote_text),ARRAY[evidence],true,ARRAY[evidence]));
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,source_id,payload,snapshot,authority,relation)
    VALUES(loc,st,1,evidence,record_id,jsonb_build_object('quote',quote_text),'{}','internal','supports');
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  BEGIN
    PERFORM studio.studio_preview_knowledge_library_link(loc,'substo',member,root,first_link);
    RAISE EXCEPTION 'Member opened a Library unlink preview';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT studio.studio_preview_knowledge_library_link(loc,'substo',owner,other,first_link) IS NULL;
  preview:=studio.studio_preview_knowledge_library_link(loc,'substo',owner,root,first_link);
  ASSERT preview @> '{"jobs":1,"citations":1,"linked":true}',preview::text;
  ASSERT studio.studio_change_knowledge_library_link(loc,'substo',owner,root,first_link,preview->>'stamp',false)->>'outcome'='ok';
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE id=first_link AND detached_at IS NOT NULL AND NOT enabled);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE id=second_link AND detached_at IS NULL AND enabled);
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE id=record_id AND deleted_at IS NULL);
  ASSERT (SELECT status FROM studio.studio_jobs WHERE id=first_job)='cancelled';
  ASSERT (SELECT status FROM studio.studio_jobs WHERE id=second_job)='queued';
  ASSERT (SELECT status FROM studio.studio_jobs WHERE id=watched_job)='queued';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner,st,1,evidence)->>'quote'=quote_text;
  ASSERT studio.studio_change_knowledge_library_link(loc,'substo',owner,root,first_link,preview->>'stamp',true)->>'outcome'='stale';
  preview:=studio.studio_preview_knowledge_library_link(loc,'substo',owner,root,first_link);
  ASSERT preview @> '{"jobs":0,"citations":1,"linked":false,"canRelink":true}',preview::text;
  ASSERT studio.studio_change_knowledge_library_link(loc,'substo',owner,root,first_link,preview->>'stamp',true)->>'outcome'='ok';
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE id=first_link AND detached_at IS NULL AND enabled);
  ASSERT (SELECT status FROM studio.studio_jobs WHERE id=first_job)='cancelled';
END $$;
ROLLBACK;
