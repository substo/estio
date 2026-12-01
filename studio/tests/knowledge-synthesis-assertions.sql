CREATE FUNCTION pg_temp.synthesis_output(insight uuid)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('headline','Imports are supported','summary','The platform imports spreadsheets.',
   'brief','## Feature'||E'\n'||'- The platform imports spreadsheets [t:'||insight||'].',
   'cited_insight_ids',jsonb_build_array(insight));
$$;

CREATE FUNCTION pg_temp.finish_synthesis(job_id uuid,output jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE lease uuid;
BEGIN
 PERFORM studio.studio_claim_jobs('synthesis-worker',50,60);
 SELECT lease_token INTO lease FROM studio.studio_jobs WHERE id=job_id;
 ASSERT studio.studio_complete_job(job_id,'synthesis-worker',lease,jsonb_build_object('output',output,'model','test-summary-model'));
END $$;

DO $$
DECLARE
 loc text:='synthesis-location'; other text:='synthesis-other'; actor text:='synthesis-owner';
 subject uuid; branch uuid; leaf uuid; sibling uuid; far_topic uuid; source uuid:=gen_random_uuid(); far_source uuid:=gen_random_uuid();
 leaf_insight uuid:=gen_random_uuid(); sibling_insight uuid:=gen_random_uuid(); far_insight uuid:=gen_random_uuid();
 job_id uuid; r jsonb; out jsonb; snap jsonb; refresh uuid:=gen_random_uuid(); fresh timestamptz;
 device uuid; lease uuid; body jsonb; rep jsonb; reservation uuid; cap_topic uuid; top_insight uuid; auto_watch uuid; auto_update uuid;
 route jsonb:='{"requested":{"kind":"chatgpt_subscription","model":"test-summary-model"},"candidates":[{"kind":"chatgpt_subscription","model":"test-summary-model"}]}';
 empty_route jsonb:='{"candidates":[]}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Synthesis',actor);
 PERFORM studio.studio_create_substo_location(other,'Other synthesis','far-owner');
 PERFORM public.test_member(loc,'synthesis-member','member');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Platform','product',ARRAY['feature'])->>'topicId')::uuid;
 branch:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Imports')->>'topicId')::uuid;
 leaf:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,branch,'Spreadsheets')->>'topicId')::uuid;
 sibling:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Pricing')->>'topicId')::uuid;
 far_topic:=(studio.studio_create_knowledge_subject(other,'substo','far-owner',gen_random_uuid(),'Foreign platform','product',ARRAY['feature'])->>'topicId')::uuid;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES
 (loc,source,'reference','Official docs','{}'),(other,far_source,'reference','Foreign notes','{}');
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES
 (loc,source,'{}',1,1),(other,far_source,'{}',1,1);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority,valid_from)
 VALUES(loc,leaf_insight,source,leaf,'approved','The platform imports spreadsheets','{"kind":"method"}','feature','official',now()),
 (loc,sibling_insight,source,sibling,'approved','The speaker reports a 10% discount','{"kind":"claim"}','pricing','expert',now()),
 (other,far_insight,far_source,far_topic,'approved','Private Location fact','{}','feature','internal',now());
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=loc);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_locations(25) WHERE location_id=loc);
 ASSERT studio.studio_claim_knowledge_synthesis(loc,1,empty_route)->0->>'outcome'='route_unavailable';
 ASSERT (SELECT stale AND brief='' FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=leaf);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=other);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc);
 ASSERT NOT has_function_privilege('anon','studio.studio_claim_knowledge_synthesis(text,integer,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','studio.studio_save_knowledge_synthesis(studio.studio_jobs,jsonb,text)','EXECUTE');

 r:=studio.studio_claim_knowledge_synthesis(loc,1,route);
 ASSERT jsonb_array_length(r)=1 AND (r->0->>'topicId')::uuid=leaf AND r->0->>'outcome'='queued',r::text;
 job_id:=(r->0->>'jobId')::uuid;
 r:=studio.studio_claim_knowledge_synthesis(loc,5,route);
 ASSERT jsonb_array_length(r)=1 AND (r->0->>'topicId')::uuid=sibling,r::text;
 ASSERT studio.studio_claim_knowledge_synthesis(loc,5,route)='[]';
 ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=loc)=2;
 ASSERT (SELECT payload#>>'{snapshot,takeaways,0,unverifiedSpeakerClaim}'='true' FROM studio.studio_jobs WHERE id=(r->0->>'jobId')::uuid);

 SELECT stale_since INTO fresh FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=leaf;
 PERFORM studio.studio_claim_jobs('synthesis-worker',50,60);
 UPDATE studio.studio_knowledge_insights SET statement='Imports CSV spreadsheets',version=version+1 WHERE location_id=loc AND id=leaf_insight;
 SELECT lease_token INTO lease FROM studio.studio_jobs WHERE id=job_id;
 out:=pg_temp.synthesis_output(leaf_insight);
 ASSERT NOT studio.studio_complete_job(job_id,'synthesis-worker',gen_random_uuid(),jsonb_build_object('output',out));
 BEGIN
   PERFORM studio.studio_complete_job(job_id,'synthesis-worker',lease,jsonb_build_object('output',pg_temp.synthesis_output(far_insight),'model','test'));
   RAISE EXCEPTION 'Accepted foreign citation';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT studio.studio_complete_job(job_id,'synthesis-worker',lease,jsonb_build_object('output',out,'model','test-summary-model'));
 ASSERT (SELECT stale AND stale_since=fresh AND brief='' FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=leaf);
 ASSERT (SELECT result->>'staleAtCompletion'='true' FROM studio.studio_jobs WHERE id=job_id);
 SELECT lease_token INTO lease FROM studio.studio_jobs WHERE id=(r->0->>'jobId')::uuid;
 ASSERT studio.studio_complete_job((r->0->>'jobId')::uuid,'synthesis-worker',lease,jsonb_build_object('output',pg_temp.synthesis_output(sibling_insight),'model','test'));

 r:=studio.studio_claim_knowledge_synthesis(loc,5,route);
 ASSERT jsonb_array_length(r)=1 AND (r->0->>'topicId')::uuid=leaf AND (r->0->>'jobId')::uuid<>job_id,r::text;
 PERFORM pg_temp.finish_synthesis((r->0->>'jobId')::uuid,out);
 r:=studio.studio_claim_knowledge_synthesis(loc,5,route);
 ASSERT jsonb_array_length(r)=1 AND (r->0->>'topicId')::uuid=branch,r::text;
 job_id:=(r->0->>'jobId')::uuid;
 SELECT payload->'snapshot' INTO snap FROM studio.studio_jobs WHERE id=job_id;
 ASSERT snap#>>'{children,0,citedInsightIds,0}'=leaf_insight::text AND snap->'takeaways'='[]';
 PERFORM pg_temp.finish_synthesis(job_id,out);
 r:=studio.studio_claim_knowledge_synthesis(loc,5,route);
 ASSERT jsonb_array_length(r)=1 AND (r->0->>'topicId')::uuid=subject,r::text;
 PERFORM pg_temp.finish_synthesis((r->0->>'jobId')::uuid,out);
 ASSERT (SELECT NOT stale AND cited_insight_ids=ARRAY[leaf_insight] FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=subject);

 r:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'knowledge_synthesis',
   jsonb_build_object('requestId',refresh,'topicId',leaf,'route',route));
 ASSERT r->>'outcome'='queued';
 job_id:=(r->>'jobId')::uuid;
 ASSERT r=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'knowledge_synthesis',
   jsonb_build_object('requestId',refresh,'topicId',leaf,'route',empty_route));
 BEGIN
   PERFORM studio.studio_edit_knowledge_brief(loc,'substo','synthesis-member',gen_random_uuid(),leaf,out-'cited_insight_ids');
   RAISE EXCEPTION 'Member pinned a brief';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',actor,gen_random_uuid(),leaf,
   '{"headline":"Owner headline","summary":"Owner summary","brief":"Owner notes"}');
 PERFORM pg_temp.finish_synthesis(job_id,out);
 ASSERT (SELECT NOT stale AND brief='Owner notes' AND model=':owner-pinned' FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=leaf);
 ASSERT (SELECT result->>'staleAtCompletion'='true' FROM studio.studio_jobs WHERE id=job_id);
 r:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'knowledge_synthesis',
   jsonb_build_object('requestId',gen_random_uuid(),'topicId',leaf,'route',route));
 ASSERT r->>'outcome'='pinned';
 BEGIN
   PERFORM studio.studio_enqueue_routed_text_run(loc,'substo',actor,'knowledge_synthesis',
     jsonb_build_object('requestId',gen_random_uuid(),'topicId',far_topic,'route',route));
   RAISE EXCEPTION 'Claimed another Location topic';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',actor,gen_random_uuid(),leaf,NULL);
 ASSERT (SELECT stale AND brief='Owner notes' AND model IS NULL FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=leaf);

 -- A Mac without the synthesis contract is rejected. The upgraded Mac uses the existing text claim and completion.
 rep:='{"handlers":["studio.text_run"],"textRouteVersion":1,"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}';
 device:=pg_temp.pair_route_device(loc,actor,'SYNTAAAA',repeat('3e',32),rep);
 route:=jsonb_build_object('requested',jsonb_build_object('kind','device_codex','model','test-summary-model'),
   'candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','model','test-summary-model','deviceId',device)));
 r:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'knowledge_synthesis',
   jsonb_build_object('requestId',gen_random_uuid(),'topicId',leaf,'route',route));
 ASSERT r->>'outcome'='route_unavailable';
 UPDATE studio.studio_devices SET report=report||'{"knowledgeSynthesisVersion":1}' WHERE id=device;
 r:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'knowledge_synthesis',
   jsonb_build_object('requestId',gen_random_uuid(),'topicId',leaf,'route',route));
 ASSERT r->>'outcome'='queued',r::text;
 job_id:=(r->>'jobId')::uuid;
 r:=studio.studio_text_device_command(repeat('3e',32),'substo','claim','{"workerId":"synthesis-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (r->0->>'id')::uuid=job_id AND r->0->>'kind'='studio.text_run',r::text;
 body:=jsonb_build_object('workerId','synthesis-mac','jobId',job_id,'leaseToken',r->0->>'lease_token','result',
   jsonb_build_object('output',out,'provider','codex','model','test-summary-model'));
 ASSERT studio.studio_text_device_command(repeat('3e',32),'substo','complete',body)='true'::jsonb;
 ASSERT (SELECT NOT stale AND model='mac_codex:test-summary-model' FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=leaf);

 -- A retired last fact clears inherited layers without funding a provider call.
 UPDATE studio.studio_knowledge_insights SET status='superseded',version=version+1 WHERE location_id=loc AND id=leaf_insight;
 r:=studio.studio_claim_knowledge_synthesis(loc,1,empty_route);
 ASSERT r->0->>'outcome'='queued';
 PERFORM pg_temp.finish_synthesis((r->0->>'jobId')::uuid,'{"headline":"","summary":"","brief":"","cited_insight_ids":[]}');
 ASSERT (SELECT NOT stale AND brief='' FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=leaf);
 -- Capacity fallback moves the same job from the Mac to a Location-funded hosted step before generation.
 UPDATE studio.studio_knowledge_insights SET status='approved',version=version+1 WHERE location_id=loc AND id=leaf_insight;
 route:=jsonb_set(route,'{candidates}',(route->'candidates')||'[{"kind":"chatgpt_subscription","model":"test-summary-model"}]');
 r:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'knowledge_synthesis',
   jsonb_build_object('requestId',gen_random_uuid(),'topicId',leaf,'route',route));
 ASSERT r->>'outcome'='queued',r::text;
 job_id:=(r->>'jobId')::uuid;
 r:=studio.studio_text_device_command(repeat('3e',32),'substo','claim','{"workerId":"synthesis-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 body:=jsonb_build_object('workerId','synthesis-mac','jobId',job_id,'leaseToken',r->0->>'lease_token',
   'failure','{"code":"subscription_capacity","message":"Waiting","retryable":true,"retryAfterSeconds":300}'::jsonb);
 ASSERT studio.studio_text_device_command(repeat('3e',32),'substo','fail',body)='"retry_scheduled"';
 ASSERT (SELECT execution_target='hosted' AND kind='studio.knowledge_synthesize' AND attempts=0
   AND j.route#>>'{actual,kind}'='chatgpt_subscription' FROM studio.studio_jobs j WHERE j.id=job_id);
 PERFORM pg_temp.finish_synthesis(job_id,out);

 -- A paid step needs the chain and the shared cap even if the request supplies it.
 ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,'{}') IS NULL;
 INSERT INTO public.settings_documents VALUES('LOCATION',loc,'location.ai','{"aiRouting":{"version":1,"chain":[{"kind":"openai_key"}]}}');
 INSERT INTO public.settings_secrets VALUES('LOCATION',loc,'location.ai','openai_api_key');
 PERFORM studio.studio_set_ai_budget(loc,'substo',actor,15000);
 reservation:=studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,'{}');
 ASSERT reservation IS NOT NULL AND studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,'{}') IS NULL;
 PERFORM studio.studio_settle_crm_ai_spend(loc,reservation,1200,'fake-summary-model',100,200,'{}');
 ASSERT (SELECT status='settled' AND operation='crm.knowledge_synthesis' FROM studio.studio_ai_usage WHERE id=reservation);

 -- Large topics prefer auto-approved evidence over an official source that needed review.
 cap_topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Large topic')->>'topicId')::uuid;
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority,valid_from)
 SELECT loc,gen_random_uuid(),source,cap_topic,'approved',repeat('Community text ',70),'{"kind":"claim"}','feature','community',now()
 FROM generate_series(1,60);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority,valid_from)
 VALUES(loc,gen_random_uuid(),source,cap_topic,'approved','An official statement','{"kind":"claim"}','feature','official',now());
 INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(loc,subject,'web_page','{"url":"https://example.test/approved"}','expert',24,true) RETURNING id INTO auto_watch;
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,proposed_statement,proposed_kind,proposed_lens,
   evidence_refs,reasoning,authority,idempotency_key)
 VALUES(loc,subject,cap_topic,'add',repeat('Creator example ',80),'example','feature',
   jsonb_build_array(jsonb_build_object('sourceId',source,'authority','expert','watchId',auto_watch,'citation',
     jsonb_build_object('quote','Creator example','basis','speaker_claim'))),'Fixture','expert','synthesis-auto')
 RETURNING id INTO auto_update;
 r:=studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),auto_update,'auto');
 ASSERT r->>'status'='auto_applied';
 top_insight:=(r->>'newInsightId')::uuid;
 UPDATE studio.studio_knowledge_insights SET valid_from=now()-interval '1 year' WHERE location_id=loc AND id=top_insight;
 snap:=studio.studio_knowledge_synthesis_snapshot(loc,cap_topic);
 ASSERT snap#>>'{takeaways,0,id}'=top_insight::text;
 ASSERT snap#>>'{takeaways,0,unverifiedSpeakerClaim}'='true';
 ASSERT (snap#>>'{coverage,totalTakeaways}')::int=62 AND (snap#>>'{coverage,includedTakeaways}')::int<48
   AND (snap#>>'{coverage,clippedStatements}')::int>0 AND octet_length(snap::text)<24000;
 RAISE NOTICE 'Knowledge synthesis SQL assertions passed';
END $$;
