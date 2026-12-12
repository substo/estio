-- Legacy command tests share this database with the application reader tests.
-- Copy only the fixtures used by each reader, inside the revision's evidence transaction.
CREATE FUNCTION public.test_copy_statement_baseline(p_location text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  INSERT INTO studio.studio_knowledge_statements
    (location_id,id,legacy_insight_id,subject_id,topic_id,status,source_id,authority,lens,valid_from,payload,superseded_by,head_revision)
  SELECT * FROM studio.studio_knowledge_baseline_statements WHERE location_id=p_location
  ON CONFLICT DO NOTHING;

  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
  SELECT b.* FROM studio.studio_knowledge_baseline_revisions b WHERE b.location_id=p_location
  ON CONFLICT DO NOTHING;

  INSERT INTO studio.studio_knowledge_statement_evidence
    (location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,source_id,payload,snapshot,
     authority,relation,actor_clerk_user_id,actor_app,captured_at)
  SELECT b.* FROM studio.studio_knowledge_baseline_evidence b
  JOIN studio.studio_knowledge_statement_revisions r
    ON (r.location_id,r.statement_id,r.revision_no)=(b.location_id,b.statement_id,b.revision_no)
  WHERE b.location_id=p_location AND r.created_xact_id=pg_current_xact_id();
END $$;
