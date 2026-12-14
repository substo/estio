-- Read-only staff lookup. Use the same current, Location-visible evidence as selected-subject research.
CREATE FUNCTION studio.studio_crm_knowledge_lookup(
 p_location text,p_app text,p_user text,p_action text,p_subject uuid DEFAULT NULL,p_focus text DEFAULT NULL,
 p_statement uuid DEFAULT NULL,p_revision bigint DEFAULT NULL,p_evidence uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved jsonb; pin jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 CASE p_action
 WHEN 'confirm' THEN
   RETURN '{"ok":true}';
 WHEN 'subjects' THEN
   RETURN jsonb_build_object('subjects',(
     SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',left(t.payload->>'name',160))
       ORDER BY lower(t.payload->>'name'),t.id),'[]')
     FROM studio.studio_knowledge_topics t
     WHERE (t.location_id,t.id)=(p_location,t.subject_id) AND t.payload ? 'subject'
       AND t.merged_into IS NULL AND coalesce(t.payload->>'visibility','') NOT IN ('private','restricted')
       AND NOT EXISTS (
         SELECT FROM studio.studio_knowledge_paste_submissions s
         JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.submission_id)=(s.location_id,s.id)
         WHERE (s.location_id,s.subject_id)=(p_location,t.id) AND r.local_only
       )
   ));
 WHEN 'search' THEN
   RETURN jsonb_build_object('items',(
     SELECT coalesce(jsonb_agg(jsonb_build_object('statementId',item->'statementId','revision',item->'revision',
       'evidenceId',item->'evidenceId','text',item->'text') ORDER BY ord),'[]')
     FROM jsonb_array_elements(studio.studio_subject_creation_research(
       p_location,p_app,p_user,p_subject,p_focus)) WITH ORDINALITY AS hit(item,ord)
   ));
 WHEN 'citation' THEN
   IF p_statement IS NULL OR p_revision IS NULL OR p_evidence IS NULL
     OR NOT studio.studio_subject_creation_root(p_location,p_subject) THEN RETURN NULL; END IF;
   pin:=studio.studio_subject_creation_item(p_location,p_app,p_user,p_subject,p_statement,p_revision,p_evidence);
   IF pin IS NULL THEN RETURN NULL; END IF;
   saved:=studio.studio_knowledge_resolve_evidence_for_reader(p_location,p_app,p_user,p_statement,p_revision,p_evidence,true);
   IF saved->>'status' IS DISTINCT FROM 'ok' OR pin->'quote' IS DISTINCT FROM saved->'quote' THEN RETURN NULL; END IF;
   -- Keep the exact saved passage and its position. CRM has no original-source or erasure actions.
   RETURN (saved-ARRAY['source','retained','conversationTurnId'])||jsonb_build_object(
     'historical',false,'headRevision',p_revision,'source',jsonb_build_object('name',saved#>'{source,name}','kind',saved#>'{source,kind}',
       'removed',saved#>'{source,removed}','originalSaved',saved#>'{source,originalSaved}','url',NULL,'recordId',NULL));
 ELSE
   RAISE EXCEPTION 'Invalid staff lookup action' USING ERRCODE='22023';
 END CASE;
END $$;

REVOKE ALL ON FUNCTION studio.studio_crm_knowledge_lookup(text,text,text,text,uuid,text,uuid,bigint,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_crm_knowledge_lookup(text,text,text,text,uuid,text,uuid,bigint,uuid)
 TO service_role;
