-- A bound paste can stage a disputed revision. Its conflict flag must survive into Review.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$OR NOT j.payload ? 'projectTopic' AND p_input ?| ARRAY['projectClaim','conflict'] THEN$old$,
   $new$OR NOT j.payload ? 'projectTopic' AND (
     p_input ?| ARRAY['projectClaim','projectRegistration','projectNeedsReview','projectAccess','projectTopic']
     OR p_input ? 'conflict' AND (
       p_input->'conflict' IS DISTINCT FROM 'true'::jsonb OR op IS DISTINCT FROM 'revise'
       OR j.payload->>'pasteProposalVersion' IS DISTINCT FROM '1'
       OR NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_runs r
         WHERE (r.location_id,r.job_id,r.version_id)=(j.location_id,j.id,p_intake.id)
           AND r.submission_id::text=j.payload->>'pasteSubmissionId'
           AND r.comparison_lease=j.lease_token)
     )
   ) THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing scoped project claim check'; END IF;
 EXECUTE patched;
END $migration$;
