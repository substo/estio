-- Agent triage on the paired Mac: route admission, device claim, validated completion and recommendation-only storage.
DO $$
DECLARE
 loc text:='triage-mac-fixture'; actor text:='triage-mac-owner'; subject uuid; device uuid; token text:=repeat('c9',32);
 result jsonb; claimed jsonb; body jsonb; job uuid; upd uuid; items jsonb; rules jsonb:='[{"id":"00000000-0000-4000-8000-000000000001","text":"Keep concrete tactics"}]';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Triage Mac fixture',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Triage subject','platform',ARRAY['offer'])->>'topicId')::uuid;
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,action,proposed_statement,proposed_kind,proposed_lens,evidence_refs,reasoning,authority,idempotency_key)
 VALUES(loc,subject,'add','Lead with a guarantee','method','feature','[]','Fixture','official','triage-mac-1') RETURNING id INTO upd;
 items:=jsonb_build_array(jsonb_build_object('id','t1','key',upd::text,'statement','Lead with a guarantee'));
 device:=pg_temp.pair_text_device(loc,actor,'TRGMACXX',token);
 ASSERT studio.studio_request_knowledge_triage(loc,'substo',actor,'updates',NULL,'location',items,rules,1,'')->>'outcome'='route_unavailable';
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeTriageVersion":1,"deviceAiRouteVersion":1,"handlers":["studio.text_run","studio.knowledge_triage"],"capacity":{"codex":true}}' WHERE id=device;
 result:=studio.studio_request_knowledge_triage(loc,'substo',actor,'updates',NULL,'location',items,rules,1,'');
 ASSERT result->>'outcome'='queued', result::text;
 job:=(result->>'jobId')::uuid;
 ASSERT studio.studio_request_knowledge_triage(loc,'substo',actor,'updates',NULL,'location',items,rules,1,'nonce')->>'outcome'='already_queued';
 ASSERT (SELECT device_id=device AND execution_target='device' AND payload->>'promptVersion'='studio.knowledge-triage.v1' FROM studio.studio_jobs WHERE id=job);
 BEGIN
   PERFORM studio.studio_request_knowledge_triage(loc,'substo','someone-else','updates',NULL,'location',items,rules,1,'x');
   RAISE EXCEPTION 'A non-member could queue triage';
 EXCEPTION WHEN insufficient_privilege OR no_data_found THEN NULL; END;
 claimed:=studio.studio_knowledge_triage_device_command(token,'substo','claim','{"workerId":"fixture-triage","limit":1,"leaseSeconds":90,"knowledgeTriageReady":true}');
 ASSERT claimed#>>'{0,id}'=job::text, claimed::text;
 body:=jsonb_build_object('workerId','fixture-triage','jobId',job,'leaseToken',claimed#>>'{0,lease_token}',
   'result',jsonb_build_object('provider','codex','model','native-default','triageDecisions',jsonb_build_array(
     '{"id":"t1","decision":"keep","reason":"Matches: concrete tactic"}'::jsonb,'{"id":"t9","decision":"skip","reason":"Unknown id is ignored"}'::jsonb)));
 ASSERT studio.studio_knowledge_triage_device_command(token,'substo','complete',jsonb_set(body,'{leaseToken}',to_jsonb(gen_random_uuid())))='false';
 ASSERT studio.studio_knowledge_triage_device_command(token,'substo','complete',body)='true';
 ASSERT studio.studio_knowledge_triage_device_command(token,'substo','complete',body)='false';
 ASSERT (SELECT j.status='succeeded' AND j.result->>'added'='1' FROM studio.studio_jobs j WHERE j.id=job);
 ASSERT (SELECT decision='keep' AND reason='Matches: concrete tactic' AND model='codex:native-default' FROM studio.studio_knowledge_update_triage WHERE location_id=loc AND update_id=upd);
 ASSERT (SELECT status='proposed' FROM studio.studio_knowledge_updates WHERE id=upd), 'Agent triage must never apply an update';
 ASSERT studio.studio_clear_knowledge_update_triage(loc,'substo',actor,NULL)=1;
 -- A previously attempted identical request is not queued again automatically.
 ASSERT studio.studio_request_knowledge_triage(loc,'substo',actor,'updates',NULL,'location',items,rules,1,'')->>'outcome'='already_attempted';
END $$;
