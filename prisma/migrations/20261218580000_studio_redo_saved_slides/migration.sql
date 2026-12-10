-- Allow a fresh slide pass on a previously successful import. Keep the prior run and frames in history.
DO $migration$
DECLARE
 definition text;
 patched text;
BEGIN
 definition := pg_get_functiondef('studio.studio_enqueue_video_pass(text,text,text,jsonb)'::regprocedure);
 patched := replace(definition,
  'parent.visual_status not in (''failed'',''skipped'')',
  'parent.visual_status not in (''ready'',''failed'',''skipped'')');
 IF patched = definition THEN RAISE EXCEPTION 'Missing slide pass eligibility check'; END IF;
 EXECUTE patched;
END $migration$;
