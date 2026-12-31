BEGIN;
DO $$
DECLARE loc text:='selection-fixture'; actor text:='selection-owner'; fixture jsonb; queued jsonb; selected text; job uuid; review_id uuid;
 snap jsonb:='{"mode":"knowledge_reading_levels","targetKind":"takeaway","cascade":{"step":"levels"}}';
BEGIN
 FOREACH selected IN ARRAY ARRAY[NULL,'selected'] LOOP
 loc:='selection-'||coalesce(selected,'implicit');
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',encode(sha256(convert_to(loc,'UTF8')),'hex'),CASE WHEN selected IS NULL THEN 'KBTASPRX' ELSE 'KBTASPRY' END);
 UPDATE studio.studio_devices SET report=jsonb_set(report||'{"knowledgeAgentBudgetVersion":1,"knowledgeReadingLevelsVersion":3,"knowledgeTakeawayModelVersion":1,"textRouteVersion":1}',
   '{codex,models}','["gpt-6-luna","selected"]') WHERE id=(fixture->>'device')::uuid;
   INSERT INTO studio.studio_jobs(location_id,kind,idempotency_key,payload,created_by_clerk_user_id,max_attempts)
   VALUES(loc,'studio.text_run','selection-test','{}',actor,1) RETURNING id INTO job;
   INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,
     request,snapshot,prompt_version,job_id,workflow)
   VALUES(loc,gen_random_uuid(),actor,'substo','{}',snap,'studio.knowledge-reading-levels.v3',job,'brand_profile') RETURNING id INTO review_id;
   queued:=studio.studio_admit_text_route(loc,'substo',actor,review_id,'{}',
     jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','model',selected))),NULL);
   ASSERT EXISTS (SELECT FROM studio.studio_jobs WHERE id=job
     AND payload ? 'model' AND payload->>'model' IS NOT DISTINCT FROM selected
     AND payload#>>'{snapshot,cascade,step}'='levels'),loc||queued::text;

 END LOOP;
END $$;
ROLLBACK;
