DO $$
DECLARE loc text:='living-code'; owner text:='living-code-owner'; app text:='substo'; subject uuid; watch uuid; area uuid; device uuid;
 context jsonb; requested jsonb; job uuid; claimed jsonb; lease uuid; route jsonb; provider text; model text; card jsonb; sc text:=repeat('d',40);
BEGIN
 SELECT subject_id,id INTO STRICT subject,watch FROM studio.studio_knowledge_watches WHERE location_id=loc AND source_type='code_changes';
 SELECT id INTO STRICT area FROM studio.studio_knowledge_topics WHERE location_id=loc AND subject_id=subject AND payload#>>'{featureArea,key}'='studio/knowledge';
 ASSERT (SELECT payload->>'name'='Knowledge Base' FROM studio.studio_knowledge_topics WHERE id=area);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_topics WHERE location_id=loc AND subject_id=subject AND payload ? 'featureArea');
 SELECT id INTO STRICT device FROM studio.studio_devices WHERE location_id=loc AND created_by=owner;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeFeatureCardVersion',1,'deviceAiRouteVersion',1,'handlers',(report->'handlers')||'"studio.knowledge_feature_card"'::jsonb,
   'codex','{"ready":true,"authenticated":true,"loginMethod":"chatgpt"}'::jsonb,'capacity','{"codex":true,"claude":false}'::jsonb)
 WHERE id=device;
 context:=jsonb_build_object('areaKey','studio/knowledge','codeMap',jsonb_build_array(jsonb_build_object('key','page:/studio/knowledge','route','/studio/knowledge')),
   'allowedFiles',jsonb_build_array(jsonb_build_object('path','app/studio/knowledge/page.tsx','blob',repeat('b',40))), 'linkedExchanges','[]'::jsonb);
 ASSERT (SELECT jsonb_array_length(studio.studio_knowledge_feature_card_route(d)->'candidates')>0 FROM studio.studio_devices d WHERE d.id=device),
   (SELECT jsonb_build_object('route',studio.studio_knowledge_feature_card_route(d),'allowed',d.allowed_kinds,'report',d.report)::text FROM studio.studio_devices d WHERE d.id=device);
 requested:=studio.studio_request_knowledge_feature_card(loc,app,owner,area,context,gen_random_uuid());
 ASSERT requested->>'outcome'='queued',requested::text;
 job:=(requested->>'jobId')::uuid;
 ASSERT (SELECT kind='studio.knowledge_feature_card' AND octet_length(payload::text)<64000 FROM studio.studio_jobs WHERE id=job);
 claimed:=studio.studio_knowledge_feature_card_device_command(repeat('9c',32),app,'claim','{"workerId":"feature-card-device","leaseSeconds":120,"researchReady":true}');
 ASSERT claimed#>>'{0,id}'=job::text,coalesce(claimed::text,'null');
 lease:=(claimed#>>'{0,lease_token}')::uuid;
 SELECT j.route INTO STRICT route FROM studio.studio_jobs j WHERE j.id=job;
 provider:=substring(route#>>'{candidates,0,kind}' from 8); model:=coalesce(route#>>'{candidates,0,model}','native-default');
 card:=jsonb_build_object(
   'headline',jsonb_build_object('text','Knowledge that stays grounded','citations',jsonb_build_array(jsonb_build_object('type','code','path','app/studio/knowledge/page.tsx','line',1,'blob',repeat('b',40)))),
   'summary',jsonb_build_object('text','Maps current product knowledge to reviewed evidence.','citations',jsonb_build_array(jsonb_build_object('type','code','path','app/studio/knowledge/page.tsx','line',1,'blob',repeat('b',40)))),
   'howItWorks',jsonb_build_array(jsonb_build_object('text','Open a subject.','citations',jsonb_build_array(jsonb_build_object('type','code','path','app/studio/knowledge/page.tsx','line',1,'blob',repeat('b',40))))),
   'implementation',jsonb_build_object('files',jsonb_build_array(jsonb_build_object('path','app/studio/knowledge/page.tsx','line',1,'description','Owns the page.','citations',jsonb_build_array(jsonb_build_object('type','code','path','app/studio/knowledge/page.tsx','line',1,'blob',repeat('b',40))))),'dataModels','[]'::jsonb,'jobs','[]'::jsonb),
   'decisions','[]'::jsonb,'ownerQuotes','[]'::jsonb,'history','[]'::jsonb,'openItems','[]'::jsonb);
 BEGIN
   PERFORM studio.studio_validate_knowledge_feature_card((SELECT j FROM studio.studio_jobs j WHERE id=job),jsonb_set(card,'{summary,citations,0,blob}',to_jsonb(repeat('f',40))));
   RAISE EXCEPTION 'Stale citation accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 ASSERT studio.studio_knowledge_feature_card_device_command(repeat('9c',32),app,'complete',jsonb_build_object('jobId',job,'workerId','feature-card-device','leaseToken',lease,
   'result',jsonb_build_object('featureCard',card,'provider',provider,'model',model,'commit',sc)))='true'::jsonb;
 ASSERT (SELECT feature_card_status='ready_for_review' AND feature_card_proposal=card AND feature_card_anchors @> jsonb_build_array(jsonb_build_object('path','app/studio/knowledge/page.tsx','blob',repeat('b',40)))
   FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=area);
 PERFORM studio.studio_knowledge_feature_card_command(loc,app,owner,gen_random_uuid(),area,'keep',card,'## How it works');
 ASSERT (SELECT feature_card_status='verified' AND headline='Knowledge that stays grounded' AND NOT stale FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=area);
 UPDATE studio.studio_knowledge_code_features SET feature=jsonb_set(feature,'{files,0,blob}',to_jsonb(repeat('e',40)))
   WHERE location_id=loc AND watch_id=watch AND feature_key='page:/studio/knowledge';
 ASSERT (SELECT feature_card_status='stale' AND stale FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=area);
 context:=jsonb_set(context,'{allowedFiles,0,blob}',to_jsonb(repeat('e',40)));
 requested:=studio.studio_request_knowledge_feature_card(loc,app,owner,area,context,gen_random_uuid());
 ASSERT requested->>'outcome'='queued';
 ASSERT studio.studio_cancel_knowledge_feature_cards(loc,app,owner,subject)=1;
 ASSERT (SELECT status='cancelled' FROM studio.studio_jobs WHERE id=(requested->>'jobId')::uuid);
 -- Leave the shared Phase 13 fixture at its current anchored blob for the service-level context test that follows.
 UPDATE studio.studio_knowledge_code_features SET feature=jsonb_set(feature,'{files,0,blob}',to_jsonb(repeat('b',40)))
   WHERE location_id=loc AND watch_id=watch AND feature_key='page:/studio/knowledge';
 ASSERT NOT has_function_privilege('authenticated','studio.studio_request_knowledge_feature_card(text,text,text,uuid,jsonb,uuid)','EXECUTE');
 ASSERT has_function_privilege('service_role','studio.studio_request_knowledge_feature_card(text,text,text,uuid,jsonb,uuid)','EXECUTE');
END $$;
