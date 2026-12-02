-- Phase 12: background triage scheduling and conversation backfill chaining. Runs after the conversations and triage fixtures (conv-loc).
DO $$
DECLARE loc text:='conv-loc'; owner text:='conv-owner'; app text:='substo'; subject uuid; upd uuid; due jsonb; watch uuid; token uuid; lease uuid:=gen_random_uuid();
 res jsonb; next_token uuid; fingerprint text:=repeat('ab',32);
BEGIN
 SELECT subject_id,id INTO subject,watch FROM studio.studio_knowledge_watches WHERE location_id=loc LIMIT 1;
 -- Preferences exist (saved by the conversations fixture) and nothing is undecided yet.
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(studio.studio_due_knowledge_triage(10)) x WHERE x->>'location_id'=loc AND x->>'target'='updates');
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,action,proposed_statement,proposed_kind,proposed_lens,evidence_refs,reasoning,authority,idempotency_key)
 VALUES(loc,subject,'add','Offer a gym snapshot','method','offer','[]','Fixture','official','bg-triage-1') RETURNING id INTO upd;
 due:=studio.studio_due_knowledge_triage(10);
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(due) x WHERE x->>'location_id'=loc AND x->>'target'='updates' AND x->>'actor'=owner AND x->>'app'=app), due::text;
 -- A failed or unroutable sweep backs off; a changed preference makes the scope due again.
 PERFORM studio.studio_mark_knowledge_triage_sweep(loc,'updates','retry',900);
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(studio.studio_due_knowledge_triage(10)) x WHERE x->>'location_id'=loc AND x->>'target'='updates');
 PERFORM studio.studio_save_knowledge_triage_preferences(loc,app,owner,gen_random_uuid(),NULL,
   jsonb_build_array(jsonb_build_object('id',gen_random_uuid()::text,'text','Keep concrete tactics about offers'),jsonb_build_object('id',gen_random_uuid()::text,'text','Skip founder backstory')));
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(studio.studio_due_knowledge_triage(10)) x WHERE x->>'location_id'=loc AND x->>'target'='updates');
 -- A decided update leaves the scope.
 INSERT INTO studio.studio_knowledge_update_triage(location_id,update_id,decision,reason,scope_key,rules_version,decided_by) VALUES(loc,upd,'keep','Fixture','location',1,owner);
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(studio.studio_due_knowledge_triage(10)) x WHERE x->>'location_id'=loc AND x->>'target'='updates');
 BEGIN PERFORM studio.studio_mark_knowledge_triage_sweep(loc,'not-a-scope','done',0); RAISE EXCEPTION 'Invalid scope accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

 -- A backlog chains the next conversation batch 45 seconds out, with a fresh token and one queued job.
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target-'_watch'||jsonb_build_object('_watch',(target->'_watch')-'quickTest'),'{_watch,leaseUntil}',to_jsonb(clock_timestamp()+interval '10 minutes')),
   next_run_at=clock_timestamp() WHERE id=watch;
 PERFORM studio.studio_queue_knowledge_watch(w) FROM studio.studio_knowledge_watches w WHERE w.id=watch;
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes'
  WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 res:=studio.studio_record_knowledge_watch_check(loc,watch,token,lease,fingerprint,NULL,'more','[{},{"read":40,"total":400}]'::jsonb);
 ASSERT res->>'chained'='true', res::text;
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT next_token FROM studio.studio_knowledge_watches WHERE id=watch;
 ASSERT next_token<>token;
 ASSERT (SELECT count(*)=1 AND bool_and(run_after>clock_timestamp()+interval '40 seconds' AND run_after<=clock_timestamp()+interval '46 seconds')
   FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_watch' AND idempotency_key='knowledge-watch:'||next_token AND status='queued');
 -- A completed backfill does not chain; a failure keeps the 5-minute backoff.
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes'
  WHERE location_id=loc AND idempotency_key='knowledge-watch:'||next_token;
 res:=studio.studio_record_knowledge_watch_check(loc,watch,next_token,lease,NULL,'Fixture failure');
 ASSERT NOT (res ? 'chained'), res::text;
 ASSERT (SELECT next_run_at BETWEEN clock_timestamp()+interval '4 minutes' AND clock_timestamp()+interval '5 minutes 1 second' FROM studio.studio_knowledge_watches WHERE id=watch);
END $$;
