-- Check the pinned transcript contract again when the device takes the lease.
-- A companion can downgrade or stop reporting a capability after enqueue.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_text_device_command_before_stage(text,text,text,jsonb,text)'::regprocedure);
  patched:=replace(def,
    $old$and attempts=0 and run_after<=clock_timestamp() order by created_at limit 1 for update skip locked;$old$,
    $new$and attempts=0 and run_after<=clock_timestamp()
      and (payload->>'workflow' is distinct from 'knowledge_extract'
        or payload#>>'{snapshot,mode}' is distinct from 'outline'
        or payload#>>'{snapshot,evidenceMode}' is distinct from 'record_text'
        or payload#>>'{snapshot,evidenceInputId}' is distinct from 'transcript'
        or (d.report->'handlers' ? 'studio.text_run' and d.report->>'knowledgeOutlineVersion'='2'
          and (payload#>>'{snapshot,evidenceVersion}' is distinct from '2' or d.report->>'knowledgeEvidenceVersion'='2')
          and (payload#>>'{snapshot,curationVersion}' is distinct from '1' or d.report->>'knowledgeCurationVersion'='1')
          and (d.report->>'textRouteVersion'='1' or
            (d.desired_config->>'textProvider'=payload->>'provider'
              and d.desired_config->>'textModel' is not distinct from payload->>'model'))))
      order by created_at limit 1 for update skip locked;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing transcript takeaway claim selection'; END IF;
  EXECUTE patched;
END $migration$;
