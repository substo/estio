-- Keep the existing authority, routing, usage and lease checks. Never reinterpret
-- a null model on a route-aware Mac as permission to pick a special model.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_admit_text_route_before_synthesis(text,text,text,uuid,jsonb,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$coalesce(c->>'model',CASE WHEN d.desired_config->>'textProvider'=p THEN d.desired_config->>'textModel' END,CASE WHEN p='codex'
   AND run.prompt_version='studio.knowledge-reading-levels.v3'
   AND run.snapshot#>>'{cascade,step}'='levels' AND run.snapshot->>'targetKind'='takeaway'
   AND d.report->>'knowledgeTakeawayModelVersion'='1'
   AND d.report#>'{codex,models}' ? 'gpt-6-luna' THEN 'gpt-6-luna' END)$old$,
    $new$CASE WHEN c ? 'model' THEN c->>'model' WHEN d.desired_config->>'textProvider'=p THEN d.desired_config->>'textModel' END$new$);
  IF def=patched THEN RAISE EXCEPTION 'Missing takeaway model admission'; END IF;
  def:=patched;
  patched:=replace(def,$old$update studio.studio_idea_reviews set execution_provider='subscription',model='mac_'$old$,
    $new$if c->>'model' is not null and c->>'model' is distinct from m then
      raise exception 'Update the Mac Companion to use this model' using errcode='22023';
    end if;
    update studio.studio_idea_reviews set execution_provider='subscription',model='mac_'$new$);
  IF def=patched THEN RAISE EXCEPTION 'Missing device model admission'; END IF;
  def:=patched;
  patched:=replace(def,$old$model=default where id=run.id returning model into m;$old$,
    $new$model=default where id=run.id returning model into m;
    if c->>'model' is not null and regexp_replace(c->>'model','^openai:','') is distinct from m then
      raise exception 'This model has no matching Studio billing rate' using errcode='22023';
    end if;$new$);
  IF def=patched THEN RAISE EXCEPTION 'Missing structured billing admission'; END IF;
  EXECUTE patched;
END $migration$;
