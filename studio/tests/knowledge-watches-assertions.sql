DO $$
DECLARE loc text:='watch-location'; other text:='watch-other'; owner text:='watch-owner'; app text:='substo';
 subject uuid; other_subject uuid; req uuid:=gen_random_uuid(); watch uuid; input jsonb; result jsonb;
 job_id uuid; token uuid; origin_token uuid; lease uuid; status jsonb; item text:='https://vendor.example/docs';
 digest text:=repeat('a',64); new_digest text:=repeat('b',64); first_record jsonb; second_record jsonb; patch jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Watch owner',owner);
 PERFORM studio.studio_create_substo_location(other,'Another Location','different-owner');
 PERFORM public.test_member(loc,'watch-member','member');
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Platform','product',ARRAY['change'])->>'topicId')::uuid;
 other_subject:=(studio.studio_create_knowledge_subject(other,app,'different-owner',gen_random_uuid(),'Another','product',ARRAY['change'])->>'topicId')::uuid;
 input:=jsonb_build_object('subjectId',subject,'sourceType','web_page','target',jsonb_build_object('url',item),
   'authority','official','cadenceHours',6,'trustAutoApply',null);
 ASSERT NOT has_function_privilege('authenticated','studio.studio_claim_due_knowledge_watches(integer)','EXECUTE');
 ASSERT has_function_privilege('service_role','studio.studio_knowledge_watch_command(text,text,text,uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','studio.studio_lock_knowledge_watch(text,uuid,uuid,uuid)','EXECUTE');
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,'watch-member',req,'create',input);
   RAISE EXCEPTION 'Member could create a watch';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input||jsonb_build_object('subjectId',other_subject));
   RAISE EXCEPTION 'Cross-Location subject accepted';
 EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL; END;
 result:=studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input);
 watch:=(result->>'id')::uuid;
 ASSERT result=studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_watches WHERE location_id=loc);
 ASSERT (SELECT enabled AND trust_auto_apply IS NULL AND cadence_hours=6 FROM studio.studio_knowledge_watches WHERE id=watch);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input||'{"cadenceHours":24}');
   RAISE EXCEPTION 'Changed request reused';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 input:=input||jsonb_build_object('id',watch);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(other,app,'different-owner',gen_random_uuid(),'enable',input||'{"enabled":false}');
   RAISE EXCEPTION 'Cross-Location update accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;

 SELECT * INTO STRICT job_id FROM studio.studio_claim_due_knowledge_watches(25);
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=0;
 SELECT (payload->>'token')::uuid INTO STRICT token FROM studio.studio_jobs WHERE id=job_id;
 origin_token:=token;
 lease:=gen_random_uuid();
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE id=job_id;
 ASSERT studio.studio_begin_knowledge_watch(loc,watch,token,lease) IS NOT NULL;
 ASSERT studio.studio_begin_knowledge_watch(other,watch,token,lease) IS NULL;
 ASSERT studio.studio_begin_knowledge_watch(loc,watch,token,gen_random_uuid()) IS NULL;
 patch:=jsonb_build_object('url',item,'description','First edition');
 first_record:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,digest,'Docs',patch,false);
 ASSERT (first_record->>'version')::integer=1;
 ASSERT studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,digest,'Docs',patch,false)=first_record;
 ASSERT studio.studio_save_knowledge_watch_evidence(other,watch,token,lease,item,digest,'Docs',patch,false) IS NULL;
 ASSERT studio.studio_checkpoint_knowledge_watch(loc,watch,token,lease,item,digest);
 status:=studio.studio_record_knowledge_watch_check(loc,watch,token,lease,digest,NULL);
 ASSERT status='{"accepted":true,"changed":true}'::jsonb;
 ASSERT (SELECT last_fingerprint=digest AND last_checked_at IS NOT NULL AND next_run_at BETWEEN
    clock_timestamp()+interval '5 hours 59 minutes' AND clock_timestamp()+interval '6 hours' FROM studio.studio_knowledge_watches WHERE id=watch);
 ASSERT studio.studio_record_knowledge_watch_check(loc,watch,token,lease,digest,NULL)='{"accepted":false}'::jsonb;

 req:=gen_random_uuid();
 result:=studio.studio_knowledge_watch_command(loc,app,owner,req,'run',input);
 ASSERT result=studio.studio_knowledge_watch_command(loc,app,owner,req,'run',input);
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',input);
 ASSERT (SELECT count(*)=2 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_watch');
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 ASSERT origin_token<>token;
 ASSERT studio.studio_record_knowledge_watch_check(loc,watch,token,lease,digest,NULL)='{"accepted":true,"changed":false}'::jsonb;
 ASSERT (SELECT version=1 FROM studio.studio_records WHERE id=(first_record->>'id')::uuid);

 FOR i IN 1..2 LOOP
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',input);
   SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
   UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes'
    WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
   IF i=1 THEN
     second_record:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,new_digest,'Renamed',
        patch||'{"description":"Second edition"}',false);
     ASSERT second_record->'id'=first_record->'id' AND second_record->>'version'='2';
   END IF;
   ASSERT studio.studio_record_knowledge_watch_check(loc,watch,token,lease,NULL,'Fixture failure')='{"accepted":true,"changed":false}'::jsonb;
   ASSERT (SELECT last_fingerprint=digest AND last_error='Fixture failure' AND next_run_at BETWEEN
      clock_timestamp()+make_interval(mins=>5*i)-interval '1 second' AND clock_timestamp()+make_interval(mins=>5*i)
      FROM studio.studio_knowledge_watches WHERE id=watch);
 END LOOP;

 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'update',input||'{"trustAutoApply":false,"cadenceHours":24}');
 ASSERT (SELECT trust_auto_apply=false AND cadence_hours=24 AND target#>>'{_watch,items,https://vendor.example/docs}'=digest
   FROM studio.studio_knowledge_watches WHERE id=watch);
 SELECT * INTO STRICT job_id FROM studio.studio_claim_due_knowledge_watches(25);
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,leaseUntil}',to_jsonb(clock_timestamp()-interval '1 second')) WHERE id=watch;
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=1;

 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'enable',input||'{"enabled":false}');
 ASSERT (SELECT NOT enabled AND target#>>'{_watch,token}' IS NULL FROM studio.studio_knowledge_watches WHERE id=watch);
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=0;
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',input);
   RAISE EXCEPTION 'Paused watch could run';
 EXCEPTION WHEN SQLSTATE 'KW002' THEN NULL; END;
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'enable',input||'{"enabled":true}');
 ASSERT (SELECT count(*) FROM studio.studio_claim_due_knowledge_watches(25))=1;
 req:=gen_random_uuid();
 result:=studio.studio_knowledge_watch_command(loc,app,owner,req,'delete',input);
 ASSERT result=studio.studio_knowledge_watch_command(loc,app,owner,req,'delete',input);
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_watches WHERE location_id=loc);
 ASSERT (SELECT version=2 AND title='Docs' AND payload->>'description'='Second edition'
   FROM studio.studio_records WHERE id=(first_record->>'id')::uuid);
END $$;
