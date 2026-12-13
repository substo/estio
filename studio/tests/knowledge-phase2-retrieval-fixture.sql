-- Load the synthetic grouped corpus into the disposable database only.
BEGIN;
SELECT set_config('studio.test_phase2_retrieval', :'phase2_retrieval', true) IS NOT NULL AS fixture_loaded;

DO $$
DECLARE
  fixture jsonb := current_setting('studio.test_phase2_retrieval')::jsonb;
  location text := fixture->>'location';
  external_location text := location||'-foreign';
  actor text := 'kb-phase2-eval-owner';
  subject uuid; other_subject uuid; external_subject uuid;
  passage jsonb; target_location text; target_subject uuid; statement uuid; evidence uuid; body text;
BEGIN
  PERFORM studio.studio_create_substo_location(location, 'Knowledge Phase 2 fixture', actor);
  PERFORM studio.studio_create_substo_location(external_location, 'Knowledge Phase 2 external fixture', actor);
  subject := (studio.studio_create_knowledge_subject(location,'substo',actor,gen_random_uuid(),
    fixture->>'subject','product',ARRAY['feature'])->>'topicId')::uuid;
  other_subject := (studio.studio_create_knowledge_subject(location,'substo',actor,gen_random_uuid(),
    'Juniper Archive','product',ARRAY['feature'])->>'topicId')::uuid;
  external_subject := (studio.studio_create_knowledge_subject(external_location,'substo',actor,gen_random_uuid(),
    fixture->>'subject','product',ARRAY['feature'])->>'topicId')::uuid;

  FOR passage IN SELECT value FROM jsonb_array_elements(fixture->'passages') LOOP
    target_location := CASE passage->>'scope' WHEN 'other-location' THEN external_location ELSE location END;
    target_subject := CASE passage->>'scope' WHEN 'other-location' THEN external_subject WHEN 'other-subject' THEN other_subject ELSE subject END;
    statement := md5('kb-phase2-eval:statement:'||(passage->>'id'))::uuid;
    evidence := md5('kb-phase2-eval:evidence:'||(passage->>'id'))::uuid;
    body := passage->>'text';

    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision)
    VALUES (target_location,statement,target_subject,target_subject,'approved','internal',1);
    INSERT INTO studio.studio_knowledge_statement_revisions
      (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
    VALUES (target_location,statement,1,body,jsonb_build_object(
      'headline',body,
      'bullets',(SELECT jsonb_agg(jsonb_build_object('text','**'||label||':** '||body,'citations',jsonb_build_array(evidence)))
        FROM unnest(ARRAY['Saved evidence','Source detail','Record scope']) label),
      'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(body),'citations',jsonb_build_array(evidence)))
    ),'current','Phase 2 grouped retrieval fixture','approved');
    INSERT INTO studio.studio_knowledge_statement_evidence
      (location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority)
    VALUES (target_location,statement,1,evidence,jsonb_build_object('quote',body),jsonb_build_object('title','Synthetic corpus','quote',body),'internal');
  END LOOP;
END $$;
COMMIT;
