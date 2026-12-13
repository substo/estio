BEGIN;
DO $$
DECLARE
  loc text:='fixture-erasure-clients'; outsider text:='fixture-erasure-clients-other';
  owner_id text:='fixture-client-owner'; member_id text:='fixture-client-member';
  device_id uuid:=gen_random_uuid(); second_device_id uuid:=gen_random_uuid();
  source_record uuid:=gen_random_uuid(); watch_id uuid:=gen_random_uuid(); paste_id uuid:=gen_random_uuid();
  request_id uuid:=gen_random_uuid(); subject_id uuid; impact jsonb; info jsonb; work jsonb;
  paste_version uuid; part uuid; fact uuid:=gen_random_uuid(); evidence uuid:=gen_random_uuid();
  marker text:='Synthetic client preview marker.'; paste_impact jsonb; paste_request uuid:=gen_random_uuid();
  token text:=encode(sha256(convert_to('fixture erasure client one','UTF8')),'hex'); second_token text:=encode(sha256(convert_to('fixture erasure client two','UTF8')),'hex'); foreign_token text:=encode(sha256(convert_to('fixture erasure client three','UTF8')),'hex');
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Client fixture',owner_id);
  PERFORM studio.studio_create_substo_location(outsider,'Other client fixture',owner_id);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
    VALUES(loc,'substo',member_id,'member');
  INSERT INTO studio.studio_devices(id,location_id,app,name,created_by,token_hash,request_id)
    VALUES(device_id,loc,'substo','Fixture Mac',owner_id,token,gen_random_uuid()),
      (second_device_id,loc,'substo','Offline fixture Mac',owner_id,second_token,gen_random_uuid()),
      (gen_random_uuid(),outsider,'substo','Other fixture Mac',owner_id,foreign_token,gen_random_uuid());
  subject_id:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),
    'Synthetic subject','product',ARRAY['feature'])->>'topicId')::uuid;
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',owner_id,subject_id,NULL,paste_id,
    convert_to(marker,'UTF8'),marker);
  impact:=studio.studio_knowledge_erasure_preview_details(loc,'substo',owner_id,'paste',paste_id);
  ASSERT impact#>>'{subjects,0,name}'='Synthetic subject';
  ASSERT (impact->'counts'->>'paste')::int=1;
  SELECT v.id INTO STRICT paste_version FROM studio.studio_knowledge_paste_versions v
    WHERE (v.location_id,v.submission_id)=(loc,paste_id);
  part:=studio.studio_knowledge_paste_part_id(paste_version,0);
  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
    VALUES(loc,fact,subject_id,subject_id,'approved','internal','{}',1);
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
    VALUES(loc,fact,1,marker,studio.studio_validate_revision_reading_levels(marker,studio.studio_knowledge_edit_levels(marker),
      ARRAY[evidence],true,ARRAY[evidence]),'Fixture','approved');
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority,relation,captured_at)
    VALUES(loc,fact,1,evidence,jsonb_build_object('submissionId',paste_id,'sourceRevisionId',paste_version,
      'partId',part,'ordinal',0,'startByte',0,'endByte',octet_length(marker),'quote',marker),
      '{"origin":"paste","title":"Synthetic original","positionStatus":"verified"}','internal','supports',clock_timestamp());
  PERFORM studio.studio_knowledge_record_quote_anchor(loc,fact,1,evidence,encode(sha256(convert_to(marker,'UTF8')),'hex'));
  paste_impact:=studio.studio_knowledge_paste_preview(loc,'substo',owner_id,subject_id,paste_id);
  PERFORM studio.studio_change_knowledge_paste(loc,'substo',owner_id,subject_id,paste_id,'forever',
    paste_impact->>'stamp',gen_random_uuid(),true);
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,fact,1,evidence)->>'quote'=marker;
  ASSERT studio.studio_knowledge_retained_citation_origins(loc,'substo',owner_id,fact,1,evidence)
    =jsonb_build_array(jsonb_build_object('kind','paste','originalId',paste_id));
  ASSERT studio.studio_list_knowledge_erasure_controls(loc,'substo',owner_id,'paste',NULL)=jsonb_build_array(paste_id);
  paste_impact:=studio.studio_knowledge_erasure_preview_details(loc,'substo',owner_id,'paste',paste_id);
  ASSERT (paste_impact#>>'{counts,current_statements}')::int=1;
  ASSERT (paste_impact#>>'{counts,lost_support}')::int=1;

  ASSERT NOT studio.studio_can_erase_knowledge(loc,'substo',member_id);
  ASSERT studio.studio_can_erase_knowledge(loc,'substo',owner_id);
  ASSERT studio.studio_knowledge_erasure_preview_details(outsider,'substo',owner_id,'paste',paste_id) IS NULL;
  BEGIN
    PERFORM studio.studio_list_knowledge_erasure_controls(loc,'substo',member_id,NULL,NULL);
    RAISE EXCEPTION 'Member received erasure control data';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT studio.studio_knowledge_erasure_browser_epoch(loc,'substo',member_id)='0';

  INSERT INTO studio.studio_knowledge_removed_library(location_id,record_id,restricted) VALUES(loc,source_record,false);
  UPDATE studio.studio_knowledge_removed_library SET original_watch_id=watch_id
    WHERE location_id=loc AND studio_knowledge_removed_library.record_id=source_record;
  ASSERT studio.studio_list_knowledge_erasure_controls(loc,'substo',owner_id,'library',NULL)=jsonb_build_array(source_record);
  ASSERT studio.studio_list_knowledge_erasure_controls(loc,'substo',owner_id,'watch',NULL)=jsonb_build_array(watch_id);
  ASSERT studio.studio_list_knowledge_erasure_controls(outsider,'substo',owner_id,'library',NULL)='[]';
  impact:=studio.studio_knowledge_erasure_preview_details(loc,'substo',owner_id,'watch',watch_id);
  ASSERT (impact->'counts'->>'library')::int=1;
  info:=studio.studio_request_knowledge_erasure(loc,'substo',owner_id,request_id,'watch',watch_id,1,impact->>'stamp');
  ASSERT info->>'outcome'='accepted';
  PERFORM studio.studio_mark_knowledge_erasure_journal(loc,request_id,1,repeat('a',64));
  ASSERT studio.studio_knowledge_erasure_browser_epoch(loc,'substo',member_id)=encode(sha256(convert_to(request_id::text,'UTF8')),'hex');
  ASSERT studio.studio_knowledge_erasure_browser_epoch(outsider,'substo',owner_id)='0';
  ASSERT studio.studio_list_knowledge_erasure_controls(loc,'substo',owner_id,'watch',NULL)='[]';
  ASSERT studio.studio_list_knowledge_erasure_controls(loc,'substo',owner_id,NULL,NULL)#>>'{0,requestId}'=request_id::text;

  ASSERT studio.studio_knowledge_erasure_cache_heartbeat(foreign_token,'substo',NULL,'[]')->'work'='[]';
  work:=studio.studio_knowledge_erasure_cache_heartbeat(token,'substo',NULL,'[]')->'work';
  ASSERT jsonb_array_length(work)=1 AND work#>>'{0,recordId}'=source_record::text;
  PERFORM studio.studio_knowledge_erasure_cache_heartbeat(second_token,'substo',NULL,work);
  PERFORM studio.studio_knowledge_erasure_cache_heartbeat(foreign_token,'substo',NULL,work);
  PERFORM studio.studio_knowledge_erasure_cache_heartbeat(token,'substo',NULL,
    jsonb_set(work,'{0,challenge}',to_jsonb(gen_random_uuid())));
  ASSERT (studio.studio_read_knowledge_erasure(loc,'substo',owner_id,request_id)->>'verifiedDeviceCaches')::int=0;
  ASSERT studio.studio_knowledge_erasure_cache_heartbeat(token,'substo',NULL,'[]')->'work'='[]';
  PERFORM studio.studio_knowledge_erasure_cache_heartbeat(token,'substo',NULL,work);
  PERFORM studio.studio_knowledge_erasure_cache_heartbeat(token,'substo',NULL,work);
  info:=studio.studio_read_knowledge_erasure(loc,'substo',owner_id,request_id);
  ASSERT (info->>'verifiedDeviceCaches')::int=1;
  ASSERT info->'pending' ?& ARRAY['browser','device','backup_expiry','database_retention'];
  info:=studio.studio_request_knowledge_erasure(loc,'substo',owner_id,paste_request,'paste',paste_id,1,paste_impact->>'stamp');
  ASSERT info->>'outcome'='accepted';
  PERFORM studio.studio_mark_knowledge_erasure_journal(loc,paste_request,2,repeat('b',64));
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,fact,1,evidence)='{"status":"erased"}';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',member_id,fact,1,evidence)='{"status":"unavailable"}';
  ASSERT NOT has_function_privilege('authenticated','studio.studio_knowledge_erasure_cache_heartbeat(text,text,text,jsonb)','EXECUTE');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_erasure_device_cache','UPDATE');
END $$;
ROLLBACK;
