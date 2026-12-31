-- Run after the Studio routing migrations and CRM fixture writers. No provider, network or live records.
BEGIN;
DO $$
DECLARE
  realm text; loc text; actor text:='reply-owner'; local_id text; token text; device uuid; req uuid; p jsonb;
  j jsonb; lease jsonb; outcome jsonb; scenario text; op text; result jsonb;
  enabled jsonb; disabled jsonb; grant_id uuid;
  claim jsonb:='{"workerId":"mac:fixture","limit":1,"resourceMode":"normal","leaseSeconds":120,"textReady":true,"replySetupVersion":1}';
  fixture_report jsonb:='{"handlers":["studio.text_run","studio.reply_setup"],"replySetupVersion":1,"textRouteVersion":1,
    "nativeSubscriptionVersion":1,"codex":{"installed":true,"ready":true,"authenticated":true,"loginMethod":"chatgpt"},
    "capacity":{"codex":true}}';
BEGIN
  ASSERT NOT has_function_privilege('authenticated','studio.studio_reply_request(text,text,text,text,uuid,text,jsonb,jsonb)','EXECUTE');
  FOREACH realm IN ARRAY ARRAY['estio','substo'] LOOP
    loc:='reply-test-'||realm;
    enabled:=jsonb_build_object('operations',jsonb_build_array('style','rehearsal'),'adapters',jsonb_build_array(realm||'/codex'));
    disabled:=jsonb_set(enabled,'{adapters}',jsonb_build_array(realm||'/claude'));
    local_id:=realm||':'||actor;
    token:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
    PERFORM public.test_location(loc,realm);
    PERFORM public.test_member(loc,actor,'admin');
    PERFORM public.test_member(loc,'other','admin');
    INSERT INTO studio.studio_devices(location_id,app,token_hash,name,request_id,created_by,seen_at,report,
      processing_enabled,desired_config,config_version,applied_config_version,config_status)
      VALUES(loc,realm,token,'Synthetic Mac',gen_random_uuid(),actor,clock_timestamp(),fixture_report,
        true,'{"features":{"text":true},"textProvider":"codex"}',1,1,'applied') RETURNING id INTO device;
    p:=jsonb_build_object('app',realm,'deviceId',device,'consent',true,'profileVersion',0,'rulesVersion',0,'routingVersion',0,
      'configVersion',1,'profile','{"tone":"Short"}'::jsonb,'sampleId','product_help','provider','codex','model',null,
      'promptVersion','conversations.setup.v1','operation','style');
    req:=gen_random_uuid(); p:=p||jsonb_build_object('requestId',req);
    BEGIN
      PERFORM studio.studio_reply_request(loc,realm,'other',realm||':other',req,'enqueue',p,enabled);
      RAISE EXCEPTION 'Another admin used the owner device';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p||'{"consent":false}',enabled)->>'status'='failed';
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,'[]')->>'status'='failed';
    INSERT INTO public.access_request(realm,email,subject,state) VALUES(realm,'owner@test.invalid',actor,'suspended') RETURNING id INTO grant_id;
    p:=p||jsonb_build_object('access',jsonb_build_array(grant_id,1));
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='failed','suspended account accepted';
    UPDATE public.access_request SET state='active',version=version+1 WHERE id=grant_id;
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='failed','stale review';
    p:=p||jsonb_build_object('access',jsonb_build_array(grant_id,2));
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p-'access',enabled)->>'status'='failed','legacy review';
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,'["style"]')->>'status'='failed','legacy rollout';
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,disabled)->>'status'='failed','different adapter';
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled-'operations')->>'status'='failed','operation off';
    UPDATE studio.studio_devices SET report=report-'replySetupVersion' WHERE id=device;
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='failed';
    UPDATE studio.studio_devices SET report=report||'{"replySetupVersion":1}' WHERE id=device;
    UPDATE studio.studio_devices SET seen_at=clock_timestamp()-interval '10 minutes' WHERE id=device;
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='failed','offline device';
    UPDATE studio.studio_devices SET seen_at=clock_timestamp(),report=jsonb_set(report,'{capacity,codex}','false') WHERE id=device;
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='failed','no capacity';
    UPDATE studio.studio_devices SET report=fixture_report WHERE id=device;
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'cancel',NULL,enabled)->>'status'='cancelled';
    ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='cancelled','late start';
    ASSERT studio.studio_reply_device_command(token,realm,'claim_scheduled',claim,actor,enabled)->'jobs'='[]','late start claimed';
    FOREACH scenario IN ARRAY ARRAY['success','rehearsal','cancel','rules','expired','lease','role','restored','rollback','interrupted',
      'suspended_claim','restored_claim','disabled_claim','suspended_extend','suspended_complete','restored_complete','disabled_complete'] LOOP
      op:=CASE WHEN scenario='rehearsal' THEN 'rehearsal' ELSE 'style' END;
      req:=gen_random_uuid();
      SELECT p||jsonb_build_object('requestId',req,'operation',op,'access',jsonb_build_array(id,version)) INTO p
        FROM public.access_request WHERE id=grant_id;
      ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='queued',scenario||' missing job';
      ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='queued';
      BEGIN
        PERFORM studio.studio_reply_request(loc,realm,'other',realm||':other',req,'read',NULL,enabled);
        RAISE EXCEPTION 'Another admin could open this request';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      ASSERT studio.studio_claim_scheduled_device(token,realm,claim-'replySetupVersion',actor,NULL)->'jobs'='[]','legacy claim';
      IF scenario IN ('suspended_claim','restored_claim','disabled_claim') THEN
        IF scenario IN ('suspended_claim','restored_claim') THEN
          UPDATE public.access_request SET state='suspended',version=version+1 WHERE id=grant_id;
        END IF;
        IF scenario='restored_claim' THEN
          UPDATE public.access_request SET state='active',version=version+1 WHERE id=grant_id;
        END IF;
        ASSERT studio.studio_reply_device_command(token,realm,'claim_scheduled',claim,actor,
          CASE WHEN scenario='disabled_claim' THEN disabled ELSE enabled END)->'jobs'='[]',scenario;
        UPDATE public.access_request SET state='active',version=version+1 WHERE id=grant_id AND state='suspended';
        ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'read',NULL,enabled)->>'status'='failed';
        CONTINUE;
      END IF;
      j:=studio.studio_reply_device_command(token,realm,'claim_scheduled',claim,actor,enabled)#>'{jobs,0}';
      ASSERT j->>'kind'='studio.reply_setup' AND j#>>'{payload,requestId}'=req::text
        AND NOT (j->'payload' ?| ARRAY['localUserId','membership','access']),scenario||' claim';
      ASSERT studio.studio_reply_device_command(token,realm,'claim_scheduled',claim,actor,enabled)->'jobs'='[]','repeat claim';
      lease:=jsonb_build_object('workerId','mac:fixture','jobId',j->'id','leaseToken',j->'lease_token','replySetupVersion',1);
      ASSERT studio.studio_reply_device_command(token,realm,'extend',lease||'{"leaseSeconds":120}',actor,enabled)='true';
      result:=jsonb_build_object('replySetupVersion',1,'requestId',req,'operation',op,'promptVersion','conversations.setup.v1',
        'executionUsage','{"provider":"codex","model":"test","funding":"subscription","inputTokens":3,"outputTokens":5,"cachedTokens":null,"elapsedMs":50}'::jsonb,
        'output',CASE WHEN op='style' THEN '{"style":"Brief","example":"Which step?"}'::jsonb ELSE '{"example":"Which step?"}'::jsonb END);
      lease:=lease||jsonb_build_object('result',result);
      ASSERT studio.studio_reply_device_command(token,realm,'complete',lease||'{"workerId":"other"}',actor,enabled)='false';
      IF scenario='cancel' THEN
        ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'cancel',NULL,enabled)->>'status'='cancelled';
      ELSIF scenario='rules' THEN
        INSERT INTO public.settings_documents(scope_id,scope_type,domain,version,payload) VALUES(loc,'LOCATION','location.replies',1,'{}');
      ELSIF scenario='expired' THEN
        UPDATE studio.studio_jobs SET payload=jsonb_set(payload,'{expiresAt}',to_jsonb(now()-interval '1 minute')) WHERE id=(j->>'id')::uuid;
      ELSIF scenario='lease' THEN
        UPDATE studio.studio_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=(j->>'id')::uuid;
      ELSIF scenario='role' THEN
        PERFORM public.test_member(loc,actor,'member');
      ELSIF scenario='restored' THEN
        UPDATE public."UserLocationRole" SET role='MEMBER' WHERE "userId"=local_id AND "locationId"=loc;
        UPDATE public."UserLocationRole" SET role='ADMIN',"updatedAt"="updatedAt"+interval '1 minute'
          WHERE "userId"=local_id AND "locationId"=loc;
      ELSIF scenario IN ('suspended_extend','suspended_complete','restored_complete') THEN
        UPDATE public.access_request SET state='suspended',version=version+1 WHERE id=grant_id;
        IF scenario='suspended_extend' THEN
          ASSERT studio.studio_reply_device_command(token,realm,'extend',lease||'{"leaseSeconds":120}',actor,enabled)='false';
        END IF;
        IF scenario='restored_complete' THEN
          UPDATE public.access_request SET state='active',version=version+1 WHERE id=grant_id;
        END IF;
      ELSIF scenario='interrupted' THEN
        ASSERT studio.studio_reply_device_command(token,realm,'fail',lease||'{"failure":{"code":"timeout","retryable":true}}',actor,enabled)='"failed"';
      END IF;
      BEGIN
        outcome:=studio.studio_reply_device_command(token,realm,'complete',lease,actor,
          CASE WHEN scenario='rollback' THEN '[]' WHEN scenario='disabled_complete' THEN disabled ELSE enabled END);
      EXCEPTION WHEN insufficient_privilege THEN ASSERT scenario='role'; outcome:='false'; END;
      ASSERT outcome=to_jsonb(scenario IN ('success','rehearsal')),scenario||' unexpected completion';
      UPDATE public.access_request SET state='active',version=version+1 WHERE id=grant_id AND state='suspended';
      IF scenario='role' THEN PERFORM public.test_member(loc,actor,'admin'); END IF;
      IF scenario='rules' THEN DELETE FROM public.settings_documents WHERE scope_id=loc; END IF;
      IF scenario IN ('success','rehearsal') THEN
        ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'read',NULL,enabled)->'result'=result;
        ASSERT studio.studio_reply_device_command(token,realm,'complete',lease,actor,enabled)='false';
        ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'read',NULL,disabled)->>'status'='failed';
        UPDATE public.access_request SET state='suspended',version=version+1 WHERE id=grant_id;
        UPDATE public.access_request SET state='active',version=version+1 WHERE id=grant_id;
        ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'read',NULL,enabled)->>'status'='failed','restored receipt';
      ELSIF scenario='interrupted' THEN
        ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'read',NULL,enabled)->>'status'='unknown';
        ASSERT studio.studio_reply_request(loc,realm,actor,local_id,req,'enqueue',p,enabled)->>'status'='unknown';
        BEGIN
          UPDATE studio.studio_jobs SET status='queued',finished_at=NULL,attempts=0 WHERE id=(j->>'id')::uuid;
          RAISE EXCEPTION 'Generic retry could replay an unknown completion';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      END IF;
      ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=loc AND idempotency_key='reply-setup:'||req)=1;
      ASSERT NOT EXISTS(SELECT FROM studio.studio_jobs WHERE id=(j->>'id')::uuid AND (payload ? 'profile' OR status IN ('queued','running'))),realm||scenario;
    END LOOP;
    ASSERT NOT EXISTS(SELECT FROM studio.studio_ai_usage WHERE location_id=loc);
  END LOOP;
END $$;
ROLLBACK;
