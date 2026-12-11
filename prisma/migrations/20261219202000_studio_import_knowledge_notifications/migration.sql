ALTER TABLE studio.studio_knowledge_import_notices ADD COLUMN deliver_after timestamptz NOT NULL DEFAULT clock_timestamp();
DROP INDEX studio.studio_knowledge_import_notices_pending;
CREATE INDEX studio_knowledge_import_notices_pending ON studio.studio_knowledge_import_notices(deliver_after,created_at)
 WHERE delivered_at IS NULL;

-- Record the reason even when there is no subject in which to create an intake.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_request_import_knowledge(text,text,text,uuid,uuid,uuid)'::regprocedure);
 patched:=replace(def,$body$IF subj IS NULL THEN RETURN jsonb_build_object('state','no_subject'); END IF;$body$,
  $body$IF subj IS NULL THEN
   PERFORM studio.studio_import_notice(p_location,p_source,'blocked','no_subject',p_app,p_actor,'{"reason":"no_subject"}');
   RETURN jsonb_build_object('state','no_subject');
  END IF;$body$);
 IF patched=def THEN RAISE EXCEPTION 'Missing import subject check'; END IF;
 EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_note_import_transcription_blocked(p_location text, p_app text, p_actor text, p_source uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 IF NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=p_location AND id=p_source AND kind='reference' AND NOT archived) THEN
  RAISE EXCEPTION 'Saved source evidence unavailable' USING ERRCODE='P0002';
 END IF;
 PERFORM studio.studio_import_notice(p_location,p_source,'blocked','transcription:'||p_reason,p_app,p_actor,
  jsonb_build_object('reason',p_reason,'step','transcription'));
END $$;
REVOKE ALL ON FUNCTION studio.studio_note_import_transcription_blocked(text,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
