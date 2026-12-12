\if :{?knowledge_v2}
BEGIN;
DO $$
DECLARE
 loc text:='statement-history-location'; other text:='statement-history-other'; actor text:='statement-owner';
 subject uuid; sibling uuid; foreign_topic uuid; flat_topic uuid;
 source uuid; foreign_source uuid; excerpt uuid; foreign_excerpt uuid; protected_excerpt uuid;
 statement_id uuid; foreign_statement uuid; citation uuid; foreign_citation uuid;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Statement history',actor);
 PERFORM studio.studio_create_substo_location(other,'Foreign statement history','foreign-statement-owner');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'History','product',ARRAY['feature'])->>'topicId')::uuid;
 sibling:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Sibling','product',ARRAY['feature'])->>'topicId')::uuid;
 foreign_topic:=(studio.studio_create_knowledge_subject(other,'substo','foreign-statement-owner',gen_random_uuid(),'Foreign history','product',ARRAY['feature'])->>'topicId')::uuid;
 flat_topic:=studio.studio_resolve_knowledge_topic(loc,'Flat history','substo',actor);
 source:=studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','History notes');
 foreign_source:=studio.studio_knowledge_ensure_source(other,foreign_topic,'pasted_notes','Foreign notes');
 excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,source,'Original quote','{}','{}');
 foreign_excerpt:=studio.studio_knowledge_save_excerpt(other,foreign_topic,foreign_source,'Foreign quote','{}','{}');
 protected_excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,source,'Revision-only quote','{}','{}');

 ASSERT (SELECT count(*) FROM pg_class WHERE oid IN (
   'studio.studio_knowledge_statements'::regclass, 'studio.studio_knowledge_statement_revisions'::regclass,
   'studio.studio_knowledge_statement_evidence'::regclass
 ) AND relrowsecurity)=3;
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_statements','SELECT');
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_statement_revisions','INSERT');
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_statement_evidence','INSERT');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_revisions);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_evidence);

 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,version)
 VALUES(loc,gen_random_uuid(),excerpt,flat_topic,'approved','Original wording','{}',4) RETURNING id INTO statement_id;
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,version)
 VALUES(other,gen_random_uuid(),foreign_excerpt,foreign_topic,'approved','Foreign wording','{}',8) RETURNING id INTO foreign_statement;
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload)
 VALUES(loc,gen_random_uuid(),statement_id,excerpt,'{"quote":"Original quote"}') RETURNING id INTO citation;
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload)
 VALUES(other,gen_random_uuid(),foreign_statement,foreign_excerpt,'{"quote":"Foreign quote"}') RETURNING id INTO foreign_citation;

 INSERT INTO studio.studio_knowledge_statements(location_id,id,legacy_insight_id,subject_id,topic_id,status,authority,head_revision)
 VALUES(loc,statement_id,statement_id,NULL,flat_topic,'approved','internal',4),
       (other,foreign_statement,foreign_statement,foreign_topic,foreign_topic,'approved','internal',8);
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,reason,original_status)
 VALUES(loc,statement_id,4,'Original wording','legacy snapshot','approved'),
       (other,foreign_statement,8,'Foreign wording','legacy snapshot','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,authority)
 VALUES(loc,statement_id,4,citation,citation,excerpt,'internal'),
       (other,foreign_statement,8,foreign_citation,foreign_citation,foreign_excerpt,'internal');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,excerpt_id,authority)
 VALUES(loc,statement_id,4,protected_excerpt,'internal');
 SET CONSTRAINTS ALL IMMEDIATE;

 BEGIN
  UPDATE studio.studio_knowledge_statements s SET topic_id=foreign_topic WHERE s.location_id=loc AND s.id=statement_id;
  RAISE EXCEPTION 'Foreign Location topic accepted with a null subject';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  UPDATE studio.studio_knowledge_statements s SET topic_id=subject,subject_id=sibling WHERE s.location_id=loc AND s.id=statement_id;
  RAISE EXCEPTION 'Topic accepted under the wrong subject';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  UPDATE studio.studio_knowledge_statements s SET superseded_by=foreign_statement WHERE s.location_id=loc AND s.id=statement_id;
  RAISE EXCEPTION 'Foreign Location successor accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,reason,original_status)
  VALUES(other,statement_id,4,'Wrong Location','test','approved');
  RAISE EXCEPTION 'Revision attached to a foreign Location Statement';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO studio.studio_knowledge_statements(location_id,id,status,authority,head_revision)
  VALUES(other,statement_id,'pending','internal',4);
  RAISE EXCEPTION 'Foreign Location head accepted for the same Statement ID';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO studio.studio_knowledge_statements(location_id,status,authority,head_revision)
  VALUES(loc,'pending','internal',4);
  RAISE EXCEPTION 'Two Statements shared a head revision';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,authority)
  VALUES(other,statement_id,4,'internal');
  RAISE EXCEPTION 'Evidence attached to a foreign Location revision';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,excerpt_id,authority)
  VALUES(loc,statement_id,4,foreign_excerpt,'internal');
  RAISE EXCEPTION 'Foreign Location excerpt accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,authority)
  VALUES(loc,statement_id,4,foreign_citation,foreign_citation,'internal');
  RAISE EXCEPTION 'Foreign Location legacy evidence accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  PERFORM set_config('studio.knowledge_prune','on',true);
  DELETE FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=protected_excerpt;
  RAISE EXCEPTION 'Prune removed an excerpt used only by revision evidence';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
COMMIT;

DO $$
DECLARE loc text:='statement-history-location'; target uuid; levels jsonb; refs jsonb;
BEGIN
 SELECT id INTO STRICT target FROM studio.studio_knowledge_statements WHERE location_id=loc;
 BEGIN
  UPDATE studio.studio_knowledge_statement_revisions SET full_text='Edited in place' WHERE location_id=loc AND statement_id=target;
  RAISE EXCEPTION 'Sealed revision updated';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  DELETE FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc AND statement_id=target;
  RAISE EXCEPTION 'Sealed revision deleted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  UPDATE studio.studio_knowledge_statement_evidence SET payload='{"quote":"Changed"}' WHERE location_id=loc AND statement_id=target;
  RAISE EXCEPTION 'Sealed evidence updated';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  DELETE FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND statement_id=target;
  RAISE EXCEPTION 'Sealed evidence deleted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,authority)
  VALUES(loc,target,4,'internal');
  RAISE EXCEPTION 'Evidence appended to a sealed revision';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;

 SELECT jsonb_agg(evidence_id ORDER BY evidence_id) INTO refs FROM studio.studio_knowledge_statement_evidence
 WHERE location_id=loc AND statement_id=target AND revision_no=4;
 levels:=jsonb_build_object('headline','Updated wording','bullets',jsonb_build_array(
   jsonb_build_object('text','**Updated wording:** The wording has changed.','citations',refs),
   jsonb_build_object('text','**Current text:** This version uses updated wording.','citations',refs),
   jsonb_build_object('text','**Revision text:** The new wording is saved.','citations',refs)),
   'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',16,'citations',refs)));
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
 VALUES(loc,target,5,'Updated wording.',levels,'test revision','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence
   (location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,authority)
 SELECT location_id,statement_id,5,evidence_id,legacy_evidence_id,excerpt_id,authority
 FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND statement_id=target AND revision_no=4;
 UPDATE studio.studio_knowledge_statements SET head_revision=5 WHERE location_id=loc AND id=target;
 SET CONSTRAINTS ALL IMMEDIATE;
 ASSERT (SELECT full_text='Original wording' AND actor_clerk_user_id IS NULL AND created_at IS NULL
   FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc AND statement_id=target AND revision_no=4);
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_statement_evidence
   WHERE location_id=loc AND statement_id=target AND revision_no=4);
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_statement_evidence
   WHERE location_id=loc AND statement_id=target AND revision_no=5);
END $$;
\else
CREATE FUNCTION pg_temp.propose(p_location text,p_subject uuid,p_key text,p_action text,p_target uuid,p_topic uuid,
 p_statement text,p_lens text,p_refs jsonb,p_path jsonb DEFAULT '[]',p_entities jsonb DEFAULT '[]',
 p_authority text DEFAULT 'official',p_kind text DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,idempotency_key,action,target_insight_id,topic_id,
  proposed_statement,proposed_lens,evidence_refs,proposed_topic_path,proposed_entities,authority,reasoning,proposed_kind)
 VALUES(p_location,p_subject,p_key,p_action,p_target,p_topic,p_statement,p_lens,p_refs,p_path,p_entities,p_authority,'Fixture evidence',p_kind)
 RETURNING id;
$$;

DO $$
DECLARE loc text:='knowledge-base-location'; other text:='knowledge-base-other'; actor text:='knowledge-owner'; app text:='substo';
 legacy uuid; legacy_insight uuid:=gen_random_uuid(); s uuid; second uuid; elsewhere uuid; a uuid; b uuid; leaf uuid; branch uuid;
 src uuid:=gen_random_uuid(); src2 uuid:=gen_random_uuid(); foreign_source uuid:=gen_random_uuid(); channel uuid:=gen_random_uuid();
 idempotency uuid:=gen_random_uuid(); request_id uuid; res jsonb; replay jsonb; u uuid; add_u uuid; rev_u uuid; stale_u uuid; watch_id uuid; official_watch uuid; community_watch uuid;
 old_i uuid; revised_i uuid; conflict_i uuid; prior_evidence uuid; root_refs jsonb; independent_refs jsonb; conflict_refs jsonb;
 denied_refs jsonb; expert_refs jsonb; i integer;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Knowledge owner',actor);
 PERFORM studio.studio_create_substo_location(other,'Another Location','different-owner');
 PERFORM public.test_member(loc,'knowledge-member','member');

 ASSERT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='studio' AND c.relrowsecurity
  AND c.relname IN ('studio_knowledge_entities','studio_knowledge_insight_entities','studio_knowledge_updates','studio_knowledge_briefs','studio_knowledge_watches'))=5;
 ASSERT NOT has_function_privilege('anon','studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb)','EXECUTE');
 ASSERT has_function_privilege('service_role','studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_update_command(text,text,text,uuid,uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_updates','INSERT');

 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES
  (loc,src,'reference','Official docs','{}'),(loc,src2,'reference','Independent source','{}'),
  (other,foreign_source,'reference','Foreign source','{}'),(loc,channel,'channel','A creator','{}');
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES
  (loc,src,'{}',1,1),(loc,src2,'{}',1,1),(other,foreign_source,'{}',1,1);
 legacy:=studio.studio_resolve_knowledge_topic(loc,' Platform ',app,actor);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload)
 VALUES(loc,legacy_insight,src,legacy,'approved','The platform imports spreadsheets','{"kind":"method"}');

 res:=studio.studio_create_knowledge_subject(loc,app,actor,idempotency,'Platform','product',ARRAY['offer','feature','pricing','change']);
 s:=(res->>'topicId')::uuid;
 ASSERT s=legacy;
 ASSERT res=studio.studio_create_knowledge_subject(loc,app,actor,idempotency,'Platform','product',ARRAY['offer','feature','pricing','change']);
 ASSERT (SELECT subject_id=s AND version=2 FROM studio.studio_knowledge_insights WHERE id=legacy_insight);
 BEGIN
  PERFORM studio.studio_create_knowledge_subject(loc,app,actor,idempotency,'Changed','product',ARRAY['feature']);
  RAISE EXCEPTION 'Changed request reused';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM studio.studio_create_knowledge_subject(loc,app,actor,gen_random_uuid(),'Platform','product',ARRAY['invalid']);
  RAISE EXCEPTION 'Duplicate subject accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM studio.studio_create_knowledge_subject(loc,app,actor,gen_random_uuid(),'Bad template','product',ARRAY['invalid']);
  RAISE EXCEPTION 'Invalid template lens accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 second:=(studio.studio_create_knowledge_subject(loc,app,actor,gen_random_uuid(),'Second','product',ARRAY['feature'])->>'topicId')::uuid;
 elsewhere:=(studio.studio_create_knowledge_subject(other,app,'different-owner',gen_random_uuid(),'Platform','product',ARRAY['feature'])->>'topicId')::uuid;
 PERFORM studio.studio_rename_knowledge_subject(loc,app,actor,gen_random_uuid(),s,'Platform docs');
 ASSERT studio.studio_resolve_knowledge_topic(loc,' platform  docs ',app,actor)=s;
 ASSERT studio.studio_resolve_knowledge_topic(loc,'Platform',app,actor)<>s;
 PERFORM studio.studio_set_knowledge_our_business(loc,app,actor,gen_random_uuid(),s);
 PERFORM studio.studio_set_knowledge_our_business(loc,app,actor,gen_random_uuid(),second);
 PERFORM studio.studio_set_knowledge_our_business(other,app,'different-owner',gen_random_uuid(),elsewhere);
 ASSERT (SELECT array_agg(id) FROM studio.studio_knowledge_topics WHERE location_id=loc AND payload#>'{subject,is_our_business}'='true')=ARRAY[second];
 BEGIN
  UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,is_our_business}','true') WHERE id=s;
  RAISE EXCEPTION 'Duplicate our business accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM studio.studio_set_knowledge_our_business(loc,app,'knowledge-member',gen_random_uuid(),s);
  RAISE EXCEPTION 'Member chosen as owner';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 a:=(studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,NULL,'Snapshots')->>'topicId')::uuid;
 b:=(studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,s,'Templates')->>'topicId')::uuid;
 leaf:=(studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,a,'Gym snapshot')->>'topicId')::uuid;
 ASSERT (studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,a,' gym  snapshot ')->>'topicId')::uuid=leaf;
 ASSERT (studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,b,'Gym snapshot')->>'topicId')::uuid<>leaf;
 ASSERT studio.studio_resolve_knowledge_topic(loc,'Gym snapshot',app,actor) NOT IN
   (SELECT id FROM studio.studio_knowledge_topics WHERE parent_id IS NOT NULL);
 request_id:=gen_random_uuid();
 res:=studio.studio_rename_knowledge_topic(loc,app,actor,request_id,leaf,'Fitness snapshot');
 ASSERT res=studio.studio_rename_knowledge_topic(loc,app,actor,request_id,leaf,'Fitness snapshot');
 ASSERT (SELECT payload->>'name'='Fitness snapshot' AND parent_id=a FROM studio.studio_knowledge_topics WHERE id=leaf);
 BEGIN
  PERFORM studio.studio_rename_knowledge_topic(loc,app,actor,gen_random_uuid(),a,' templates ');
  RAISE EXCEPTION 'Duplicate sibling topic name accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM studio.studio_rename_knowledge_topic(other,app,'different-owner',gen_random_uuid(),leaf,'Foreign rename');
  RAISE EXCEPTION 'Cross-Location rename accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 PERFORM studio.studio_rename_knowledge_topic(loc,app,actor,gen_random_uuid(),leaf,'Gym snapshot');
 BEGIN
  PERFORM studio.studio_move_knowledge_topic(loc,app,actor,gen_random_uuid(),a,leaf);
  RAISE EXCEPTION 'Cycle accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM studio.studio_move_knowledge_topic(loc,app,actor,gen_random_uuid(),a,second);
  RAISE EXCEPTION 'Cross-subject move accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN
  PERFORM studio.studio_move_knowledge_topic(loc,app,actor,gen_random_uuid(),a,elsewhere);
  RAISE EXCEPTION 'Cross-Location move accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 PERFORM studio.studio_move_knowledge_topic(loc,app,actor,gen_random_uuid(),a,b);
 ASSERT (SELECT parent_id=b AND depth=2 FROM studio.studio_knowledge_topics WHERE id=a);
 ASSERT (SELECT parent_id=a AND depth=3 FROM studio.studio_knowledge_topics WHERE id=leaf);
 branch:=s;
 FOR i IN 1..8 LOOP
  branch:=(studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,branch,'Depth '||i)->>'topicId')::uuid;
 END LOOP;
 BEGIN
  PERFORM studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,branch,'Beyond limit');
  RAISE EXCEPTION 'Depth above eight accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

 INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,stale,stale_since)
 SELECT loc,x,'headline','summary','brief',false,NULL FROM unnest(ARRAY[s,a,b,leaf,second]) x;
 INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(loc,s,'web_page','{"url":"https://example.test/official"}','official',24,true) RETURNING id INTO official_watch;
 INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(loc,s,'web_page','{"url":"https://example.test/community"}','community',24,true) RETURNING id INTO community_watch;
 root_refs:=jsonb_build_array(jsonb_build_object('sourceId',src,'authority','official','watchId',official_watch,'citation',
  jsonb_build_object('quote','Snapshots support appointment reminders','start_sec',42)));
 independent_refs:=jsonb_build_array(jsonb_build_object('sourceId',src2,'authority','community','watchId',community_watch,'citation',
  jsonb_build_object('quote','I enabled appointment reminders','start_sec',13)));
 add_u:=pg_temp.propose(loc,s,'add','add',NULL,NULL,'Gym snapshots support automatic appointment reminders','feature',
  root_refs,'["Templates","Snapshots","Gym snapshot"]',
  jsonb_build_array(jsonb_build_object('kind','creator','role','by','name',' A  Creator ','channelRecordId',channel)), 'official','example');
 request_id:=gen_random_uuid();
 res:=studio.studio_apply_knowledge_update(loc,app,actor,request_id,add_u,'auto');
 old_i:=(res->>'newInsightId')::uuid;
 ASSERT res->>'status'='auto_applied' AND old_i IS NOT NULL;
 ASSERT res=studio.studio_apply_knowledge_update(loc,app,actor,request_id,add_u,'auto');
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(loc,app,actor,request_id,add_u,'owner');
  RAISE EXCEPTION 'Different apply request reused';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM pg_temp.propose(loc,s,'add','add',NULL,NULL,'Idempotency key duplicate','feature',root_refs);
  RAISE EXCEPTION 'Duplicate proposal key accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_evidence WHERE insight_id=old_i AND authority='official')=1;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_reviews WHERE insight_id=old_i)=1;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_briefs WHERE location_id=loc AND stale)=4;
 ASSERT (SELECT bool_and(stale_since IS NOT NULL) FROM studio.studio_knowledge_briefs WHERE location_id=loc AND stale);
 ASSERT (SELECT i.topic_id=leaf AND i.subject_id=s AND i.payload->>'kind'='example' AND i.valid_from IS NOT NULL
    FROM studio.studio_knowledge_insights i WHERE i.id=old_i);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_insight_entities ie JOIN studio.studio_knowledge_entities e
   ON (e.location_id,e.id)=(ie.location_id,ie.entity_id) WHERE ie.insight_id=old_i AND e.name_key='a creator'
   AND e.channel_record_id=channel AND ie.role='by');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_candidates(loc,app,actor,s,'appointment reminders','feature',10) WHERE id=old_i);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_candidates(loc,app,actor,s,'automatc appontment remiders','feature',10) WHERE id=old_i);
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_candidates(loc,app,actor,second,'appointment reminders',NULL,10));
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_candidates(loc,app,actor,s,'appointment reminders','pricing',10));
 BEGIN
  PERFORM studio.studio_knowledge_candidates(loc,app,'different-owner',s,'appointment reminders',NULL,10);
  RAISE EXCEPTION 'Candidate lookup ignored Location membership';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 u:=pg_temp.propose(loc,s,'corroborate','corroborate',old_i,NULL,NULL,NULL,independent_refs,p_authority=>'community');
 ASSERT (SELECT target_version FROM studio.studio_knowledge_updates WHERE id=u)=1;
 PERFORM studio.studio_apply_knowledge_update(loc,app,'knowledge-member',gen_random_uuid(),u,'auto');
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_evidence WHERE insight_id=old_i)=2;
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_evidence WHERE insight_id=old_i AND source_id=src2 AND authority='community');
 request_id:=gen_random_uuid();
 res:=studio.studio_undo_knowledge_update(loc,app,actor,request_id,u);
 ASSERT (res->>'undone')::boolean;
 ASSERT res=studio.studio_undo_knowledge_update(loc,app,actor,request_id,u);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_evidence WHERE insight_id=old_i)=1;
 ASSERT (SELECT version=3 FROM studio.studio_knowledge_insights WHERE id=old_i);
 BEGIN
  PERFORM studio.studio_undo_knowledge_update(loc,app,actor,gen_random_uuid(),add_u);
  RAISE EXCEPTION 'Undo ignored newer takeaway version';
 EXCEPTION WHEN serialization_failure THEN NULL; END;

 SELECT id INTO prior_evidence FROM studio.studio_knowledge_evidence WHERE insight_id=old_i;
 stale_u:=pg_temp.propose(loc,s,'stale','retire',old_i,NULL,NULL,NULL,'[]');
 rev_u:=pg_temp.propose(loc,s,'revise','revise',old_i,NULL,'Gym snapshots support SMS appointment reminders','feature',
   jsonb_build_array(jsonb_build_object('evidenceId',prior_evidence,'authority','official','watchId',official_watch)));
 res:=studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),rev_u,'auto');
 revised_i:=(res->>'newInsightId')::uuid;
 ASSERT (SELECT status='superseded' AND superseded_by=revised_i AND version=4 FROM studio.studio_knowledge_insights WHERE id=old_i);
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_candidates(loc,app,actor,s,'appointment reminders',NULL,20) WHERE id=old_i);
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),stale_u,'owner');
  RAISE EXCEPTION 'Stale destructive proposal applied';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
  PERFORM studio.studio_mutate_knowledge_insight(loc,app,actor,old_i,gen_random_uuid(),4,'reopen',NULL,'{"mode":"keep"}','');
  RAISE EXCEPTION 'Legacy review reopened superseded insight';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM studio.studio_undo_knowledge_update(loc,app,actor,gen_random_uuid(),rev_u);
 ASSERT (SELECT status='approved' AND superseded_by IS NULL AND version=5 FROM studio.studio_knowledge_insights WHERE id=old_i);
 ASSERT (SELECT status='superseded' FROM studio.studio_knowledge_insights WHERE id=revised_i);

 conflict_refs:=jsonb_build_array(jsonb_build_object('sourceId',src2,'authority','internal','citation',jsonb_build_object('quote','Manual reminders only')));
 u:=pg_temp.propose(loc,s,'conflict','contradict',old_i,NULL,'Gym snapshots require manual reminders','feature',conflict_refs,p_authority=>'internal');
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),u,'auto');
  RAISE EXCEPTION 'Conflict auto-applied';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),u,'owner');
  RAISE EXCEPTION 'Conflict applied without owner preference';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 res:=studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),u,'owner','{"winner":"target","statement":"Gym snapshots require manual SMS reminders"}');
 conflict_i:=(res->>'newInsightId')::uuid;
 ASSERT (res->>'preferredInsightId')::uuid=old_i;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_insights WHERE id IN (old_i,conflict_i) AND status='approved')=2;
 ASSERT (SELECT statement FROM studio.studio_knowledge_insights WHERE id=conflict_i)='Gym snapshots require manual SMS reminders';

 u:=pg_temp.propose(loc,s,'retire','retire',conflict_i,NULL,NULL,NULL,'[]');
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(loc,app,'knowledge-member',gen_random_uuid(),u,'owner');
  RAISE EXCEPTION 'Member attempted owner decision';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),u,'owner');
 ASSERT (SELECT status='superseded' AND superseded_by IS NULL FROM studio.studio_knowledge_insights WHERE id=conflict_i);

 INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(loc,s,'web_page','{"url":"https://example.test/docs"}','official',24,false) RETURNING id INTO watch_id;
 denied_refs:=jsonb_build_array((root_refs->0)||jsonb_build_object('watchId',watch_id));
 u:=pg_temp.propose(loc,s,'blocked-watch','add',NULL,NULL,'Automatic watch addition','feature',denied_refs);
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),u,'auto');
  RAISE EXCEPTION 'Explicit watch opt-out ignored';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT (studio.studio_dismiss_knowledge_update(loc,app,actor,gen_random_uuid(),u)->>'status')='dismissed';
 INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(loc,s,'web_page','{"url":"https://example.test/tips"}','expert',24,true) RETURNING id INTO watch_id;
 expert_refs:=jsonb_build_array((independent_refs->0)||jsonb_build_object('watchId',watch_id,'authority','expert'));
 u:=pg_temp.propose(loc,s,'trusted-watch','add',NULL,NULL,'Automatic watch addition','feature',expert_refs,p_authority=>'expert');
 res:=studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),u,'auto');
 PERFORM studio.studio_undo_knowledge_update(loc,app,actor,gen_random_uuid(),u);
 ASSERT (SELECT status='superseded' FROM studio.studio_knowledge_insights WHERE id=(res->>'newInsightId')::uuid);
 u:=pg_temp.propose(loc,s,'cross-location','add',NULL,NULL,'Alien evidence','feature',
   jsonb_build_array((root_refs->0)||jsonb_build_object('sourceId',foreign_source)));
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(loc,app,actor,gen_random_uuid(),u,'owner');
  RAISE EXCEPTION 'Cross-Location citation accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM studio.studio_apply_knowledge_update(other,app,'different-owner',gen_random_uuid(),u,'owner');
  RAISE EXCEPTION 'Cross-Location update accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN
  PERFORM pg_temp.propose(loc,second,'wrong-target','retire',old_i,NULL,NULL,NULL,'[]');
  RAISE EXCEPTION 'Cross-subject target accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;

 -- Merge retains a non-conflicting child hierarchy and sends references to the destination.
 branch:=(studio.studio_create_knowledge_topic(loc,app,actor,gen_random_uuid(),s,leaf,'Reminders')->>'topicId')::uuid;
 UPDATE studio.studio_knowledge_briefs SET stale=false,stale_since=NULL WHERE location_id=loc;
 PERFORM studio.studio_merge_knowledge_topics(loc,app,actor,gen_random_uuid(),leaf,b);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE id=leaf);
 ASSERT (SELECT parent_id=b AND depth=2 FROM studio.studio_knowledge_topics WHERE id=branch);
 ASSERT (SELECT topic_id=b FROM studio.studio_knowledge_insights WHERE id=old_i);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_briefs WHERE location_id=loc AND stale)=3;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE topic_id=leaf);
 ASSERT (SELECT stale=false FROM studio.studio_knowledge_briefs WHERE topic_id=second);
END $$;
\endif
