create function public.test_knowledge_agent_pair(w text,actor text,code text,hash text) returns uuid language plpgsql as $$
declare r jsonb; h text:=encode(sha256(convert_to(code,'UTF8')),'hex'); d uuid;
begin
 r:=studio.studio_device_pair_start('substo','Test Mac','macOS',h,code);
 perform studio.studio_device_pairing_action(w,'substo',actor,'approve',code,gen_random_uuid());
 r:=studio.studio_device_pair_poll('substo',(r->>'pairingId')::uuid,h,hash);d:=(r->>'deviceId')::uuid;
 update studio.studio_devices set processing_enabled=true,desired_config='{"features":{"text":true},"textProvider":"codex","textModel":null}',config_version=2,applied_config_version=2,config_status='applied',seen_at=clock_timestamp(),report='{"handlers":["studio.text_run"],"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}' where id=d;
 return d;
end $$;

-- A pasted passage enters the agent the way the Knowledge chat sends it: one Ask AI message. The same request id replays the same job.
CREATE FUNCTION public.test_knowledge_agent_paste(loc text, actor text, subject uuid, focus uuid, passage text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
 r:=studio.studio_ask_knowledge(loc,'substo',actor,md5('fixture-paste:'||loc||':'||passage)::uuid,subject,focus,passage);
 RETURN (r-'reused')||jsonb_build_object('pilot',r->>'outcome'='queued');
END $$;

-- A chat message becomes several source parts (the message, the focus line and the instructions). The agent must read them all.
CREATE FUNCTION public.test_knowledge_agent_read_rest(token text, body jsonb, revision uuid, first_part uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE loc text; src uuid; text_body text; pid uuid; ids jsonb:='[]';
BEGIN
 SELECT location_id,source_id INTO loc,src FROM studio.studio_knowledge_agent_intakes WHERE id=revision;
 IF to_regproc('studio.studio_knowledge_source_record') IS NOT NULL THEN
   EXECUTE 'SELECT payload->>''description'' FROM studio.studio_knowledge_source_record($1,$2)' INTO text_body USING loc,src;
 ELSE SELECT payload->>'description' INTO text_body FROM studio.studio_records WHERE location_id=loc AND id=src; END IF;
 FOR pid IN SELECT part_id FROM studio.studio_knowledge_agent_parts(revision,text_body) ORDER BY ordinal LOOP
   IF pid<>first_part THEN
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
       body||jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',revision,'chunkId',pid)));
   END IF;
   ids:=ids||to_jsonb(pid);
 END LOOP;
 RETURN ids;
END $$;

-- Fixture-only copy of the retired owner-takeaway writer, so the fixture needs no retired SQL object.
CREATE FUNCTION public.test_record_owner_knowledge(p_location text, p_app text, p_user text, p_request uuid, p_subject uuid, p_name text, p_takeaways jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE request_body jsonb; result jsonb; v_topic uuid; takeaway_id uuid; source_id uuid;
 takeaway_ids uuid[]:='{}'; item jsonb; citation jsonb; statement text; title text; category text;
BEGIN
 IF to_regprocedure('studio.studio_record_owner_knowledge(text,text,text,uuid,uuid,text,jsonb)') IS NOT NULL THEN
   -- Earlier in the migration chain the original writer still exists and is used as is.
   EXECUTE 'SELECT studio.studio_record_owner_knowledge($1,$2,$3,$4,$5,$6,$7)' INTO request_body USING p_location,p_app,p_user,p_request,p_subject,p_name,p_takeaways;
   RETURN request_body;
 END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF jsonb_typeof(p_takeaways) IS DISTINCT FROM 'array' OR octet_length(p_takeaways::text)>48000 THEN
   RAISE EXCEPTION 'Invalid owner takeaways' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_takeaways) NOT BETWEEN 1 AND 12 THEN
   RAISE EXCEPTION 'Supply one to twelve owner takeaways' USING ERRCODE='22023';
 END IF;
 request_body:=jsonb_build_object('action','owner_takeaways','app',p_app,'actor',p_user,'subjectId',p_subject,
   'name',p_name,'takeaways',p_takeaways);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,request_body);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 v_topic:=studio.studio_knowledge_child_topic(p_location,p_subject,p_subject,p_name,p_app,p_user);
 UPDATE studio.studio_knowledge_topics t SET payload=t.payload||'{"kind":"aspect"}' WHERE t.location_id=p_location AND t.id=v_topic;
 FOR item IN SELECT value FROM jsonb_array_elements(p_takeaways) LOOP
   statement:=btrim(item->>'statement');
   category:=studio.studio_knowledge_category(item->'category');
   IF jsonb_typeof(item->'statement') IS DISTINCT FROM 'string' OR char_length(statement) NOT BETWEEN 1 AND 4000
     OR statement !~ '[^[:space:]]' OR jsonb_typeof(item->'citations') IS DISTINCT FROM 'array' THEN
     RAISE EXCEPTION 'Each takeaway needs a statement and citations' USING ERRCODE='22023';
   END IF;
   IF jsonb_array_length(item->'citations') NOT BETWEEN 1 AND 8 THEN
     RAISE EXCEPTION 'Each takeaway needs one to eight citations' USING ERRCODE='22023';
   END IF;
   takeaway_id:=gen_random_uuid();
   FOR citation IN SELECT value FROM jsonb_array_elements(item->'citations') LOOP
     title:=btrim(citation->>'title');
     IF jsonb_typeof(citation) IS DISTINCT FROM 'object'
       OR citation-ARRAY['title','quote','source_url','pathLine','type','path','version']<>'{}'
       OR jsonb_typeof(citation->'title') IS DISTINCT FROM 'string' OR char_length(title) NOT BETWEEN 1 AND 160
       OR jsonb_typeof(citation->'quote') IS DISTINCT FROM 'string'
       OR char_length(btrim(citation->>'quote')) NOT BETWEEN 1 AND 1200 THEN
       RAISE EXCEPTION 'Invalid owner citation' USING ERRCODE='22023';
     END IF;
     source_id:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
       studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Pasted notes'),btrim(citation->>'quote'),
       jsonb_strip_nulls(jsonb_build_object('path',citation->'path','pathLine',citation->'pathLine','type',citation->'type',
         'version',citation->'version','sourceUrl',citation->'source_url','pastedAt',clock_timestamp())),
       jsonb_build_object('origin','owner_authored','_title',title));
     IF NOT takeaway_id=ANY(takeaway_ids) THEN
       INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority,valid_from)
       VALUES(p_location,takeaway_id,source_id,v_topic,'approved',statement,jsonb_strip_nulls(jsonb_build_object(
         'id',takeaway_id,'kind','claim','origin','owner_authored','category',category,
         'created_by_clerk_user_id',p_user,'created_at',clock_timestamp())),'internal',clock_timestamp());
       takeaway_ids:=array_append(takeaway_ids,takeaway_id);
     END IF;
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
     VALUES(p_location,gen_random_uuid(),takeaway_id,source_id,citation-'title','internal');
   END LOOP;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,takeaway_id,'create',NULL,'{"origin":"owner_authored"}');
 END LOOP;
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[v_topic]);
 result:=jsonb_build_object('topicId',v_topic,'takeawayIds',takeaway_ids);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,takeaway_ids[1],request_body,result);
 RETURN result;
END $$;

CREATE FUNCTION public.test_knowledge_agent_fixture(loc text, actor text, provider text, token text, code text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE subject uuid; alerts uuid; empty uuid; devices uuid; calendars uuid; takeaway uuid; device uuid; notify uuid; basics uuid;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Orchard Guide fixture',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard Guide','product',ARRAY['feature'])->>'topicId')::uuid;
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Account access');
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Calendar subscriptions');
 alerts:=(public.test_record_owner_knowledge(loc,'substo',actor,gen_random_uuid(),subject,'Frost alerts',
   '[{"statement":"Orchard Guide sends frost alerts at 2°C by default. Growers can change the threshold in Alerts settings.","citations":[{"title":"Orchard Guide field handbook","quote":"The default frost alert threshold is 2°C. You can change it in Alerts settings."}]}]')->>'topicId')::uuid;
 PERFORM public.test_record_owner_knowledge(loc,'substo',actor,gen_random_uuid(),subject,'Account access',
   '[{"statement":"Growers invite orchard collaborators by email. Viewers can read logs and owners can change settings.","citations":[{"title":"Orchard Guide field handbook","quote":"Invite orchard collaborators by email. Viewers can read logs."}]}]');
 PERFORM public.test_record_owner_knowledge(loc,'substo',actor,gen_random_uuid(),subject,'Calendar subscriptions',
   '[{"statement":"Orchard Guide exports pruning events as iCalendar entries.","citations":[{"title":"Orchard Guide field handbook","quote":"Export pruning events as iCalendar entries."}]}]');
 empty:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Soil tests')->>'topicId')::uuid;
 notify:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'How alerts reach growers')->>'topicId')::uuid;
 -- A fact that sits inside a longer takeaway in a different topic from the one the owner is viewing.
 basics:=(public.test_record_owner_knowledge(loc,'substo',actor,gen_random_uuid(),subject,'Product basics',
   '[{"statement":"Orchard Guide is a field notebook for growers. It works offline in the orchard, keeps every log on the grower''s account, and its frost and pruning alerts never send paid SMS messages.","citations":[{"title":"Orchard Guide field handbook","quote":"Alerts never send paid SMS messages."}]}]')->>'topicId')::uuid;
 SELECT id INTO STRICT takeaway FROM studio.studio_knowledge_insights WHERE location_id=loc AND topic_id=alerts;
 device:=public.test_knowledge_agent_pair(loc,actor,code,token);
 -- Codex readiness also supports seeding the Ask AI tool handoff for a Claude run. Research still selects Claude.
 IF provider='claude' THEN
   INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload,version)
   VALUES('LOCATION',loc,'location.ai','{"aiRouting":{"chain":[{"kind":"device_claude"},{"kind":"device_codex"}]}}',1)
   ;
 END IF;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=jsonb_build_object(
   'knowledgeAgentVersion',1,'knowledgeAgentProviders',jsonb_build_array(provider),'deviceAiRouteVersion',1,'studioAgentVersion',4,'knowledgeChatVersion',1,'knowledgeOwnerVersion',1,
   'knowledgeCodeVersion',1,'knowledgeDiscoveryVersion',1,'knowledgeConversationLearningVersion',1,
   'handlers',jsonb_build_array('studio.text_run','studio.knowledge_agent'),
   'capacity',jsonb_build_object(provider,true,'codex',true),provider,jsonb_build_object('ready',true,'authenticated',true,
   'loginMethod',CASE provider WHEN 'claude' THEN 'claudeai' ELSE 'chatgpt' END))
   ||CASE WHEN provider='claude' THEN '{"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"}}' ELSE '{}' END::jsonb
 WHERE id=device;
 INSERT INTO studio.studio_knowledge_agent_locations VALUES (loc);
 RETURN jsonb_build_object('subject',subject,'alerts',alerts,'empty',empty,'notify',notify,'basics',basics,'takeaway',takeaway,'device',device);
END $$;

-- Stand-in agent checks authorization, replay, coverage, stale base and queue-atomic publication in PG17.
DO $$
DECLARE loc text:='knowledge-agent-sql'; actor text:='knowledge-agent-owner'; token text:=repeat('d9',32);
 fixture jsonb; subject uuid; alerts uuid; empty uuid; target uuid; foreign_id uuid;
 paste text:='The correct frost alert default is 3°C. Growers can change it in Alerts settings.';
 saved jsonb; claim jsonb; body jsonb; args jsonb; response jsonb; part_id uuid; proposal_id uuid;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBPAABCD');
 subject:=(fixture->>'subject')::uuid; alerts:=(fixture->>'alerts')::uuid; empty:=(fixture->>'empty')::uuid; target:=(fixture->>'takeaway')::uuid;
 SELECT id INTO foreign_id FROM studio.studio_knowledge_topics WHERE location_id='discovery-foreign' AND id=subject_id;
 saved:=public.test_knowledge_agent_paste(loc,actor,subject,alerts,paste);
 ASSERT saved->>'pilot'='true', saved::text;
 ASSERT public.test_knowledge_agent_paste(loc,actor,subject,alerts,paste)->>'jobId'=saved->>'jobId';
 ASSERT (SELECT count(*)=1 FROM studio.studio_records WHERE location_id=loc AND position(paste in payload->>'description')>0);
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim',
   '{"workerId":"kb-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=saved->>'jobId',claim::text;
 body:=jsonb_build_object('workerId','kb-fixture','jobId',claim->'id','leaseToken',claim->'lease_token',
   'capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','list_outline','input',jsonb_build_object('rootId',empty)));
 ASSERT response->>'approvedCount'='0' AND response->>'coverage'='complete',response::text;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','search_knowledge','input',jsonb_build_object('query','frost alerts')));
 ASSERT response#>>'{items,0,id}'=target::text AND (response->>'eligibleCount')::int=4,response::text;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
     body||jsonb_build_object('tool','read_section','input',jsonb_build_object('id',foreign_id)));
   RAISE EXCEPTION 'Cross-Location section was reachable';
 EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claim#>'{payload,sourceRevisionId}')));
 ASSERT position(paste in response->>'text')>0,response::text;
 part_id:=(response->>'partId')::uuid;
 args:=jsonb_build_object('requestKey','frost-threshold','operation','revise','targetTopicId',alerts,'targetIds',jsonb_build_array(target),
   'baseVersions',jsonb_build_object(target,9999),'text','Orchard Guide sends frost alerts at 3°C by default. Growers can change the threshold in Alerts settings.',
   'reason','The new field handbook corrects the threshold.',
   'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',paste)));
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',args));
   RAISE EXCEPTION 'Stale version accepted';
 EXCEPTION WHEN SQLSTATE 'KA002' THEN NULL; END;
 args:=args||jsonb_build_object('baseVersions',jsonb_build_object(target,(SELECT version FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=target)));
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',args));
 proposal_id:=(response->>'proposalId')::uuid;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND id=proposal_id);
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',args))=response;
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',public.test_knowledge_agent_read_rest(token,body,(claim#>>'{payload,sourceRevisionId}')::uuid,part_id),'skipReason','Context lines of the chat message','proposalIds',jsonb_build_array(proposal_id))));
 ASSERT response->>'proposalCount'='1';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND id=proposal_id);
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0));
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body||jsonb_build_object('leaseToken',gen_random_uuid()))='false';
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body)='true';
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',body)='true';
 ASSERT (SELECT count(*)=1 AND bool_and(action='revise' AND target_insight_id=target AND status='proposed')
   FROM studio.studio_knowledge_updates WHERE location_id=loc AND id=proposal_id);
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),proposal_id,'owner','{}')->>'status'='applied';
END $$;

-- A takeaway already stated anywhere in the subject cannot be inserted again, even from inside a longer takeaway.
DO $$
DECLARE loc text:='knowledge-agent-dup'; actor text:='knowledge-agent-dup-owner'; token text:=repeat('e7',32);
 fixture jsonb; subject uuid; notify uuid; basics uuid; paste text; saved jsonb; claim jsonb; body jsonb; response jsonb; part_id uuid; args jsonb;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBPBABCD');
 subject:=(fixture->>'subject')::uuid; notify:=(fixture->>'notify')::uuid;
 paste:='Orchard Guide frost and pruning alerts never send paid SMS messages. Growers can also attach a photo to any log entry.';
 saved:=public.test_knowledge_agent_paste(loc,actor,subject,notify,paste);
 claim:=studio.studio_knowledge_agent_device_command(token,'substo','claim',
   '{"workerId":"kb-dup","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 body:=jsonb_build_object('workerId','kb-dup','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claim#>'{payload,sourceRevisionId}')));
 part_id:=(response->>'partId')::uuid;
 args:=jsonb_build_object('requestKey','sms','operation','insert','targetTopicId',notify,
   'text','Orchard Guide alerts never send paid SMS messages.','reason','New fact.',
   'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote','Orchard Guide frost and pruning alerts never send paid SMS messages.')));
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',args));
 ASSERT response->>'error'='already_stated' AND response#>>'{existing,path}'='Orchard Guide > Product basics'
   AND response#>>'{existing,id}'=(SELECT id::text FROM studio.studio_knowledge_insights WHERE location_id=loc AND topic_id=(fixture->>'basics')::uuid),response::text;
 ASSERT NOT (SELECT staged ? 'sms' FROM studio.studio_knowledge_agent_intakes WHERE job_id=(claim->>'id')::uuid);
 -- A genuinely new fact in the same run still stages.
 args:=jsonb_build_object('requestKey','photo','operation','insert','targetTopicId',notify,
   'text','Growers can attach a photo to any log entry.','reason','New fact.',
   'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote','Growers can also attach a photo to any log entry.')));
 response:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',args));
 ASSERT response ? 'proposalId',response::text;
 -- A changed value is not an exact restatement of the old one, so a revise is still reached through the existing path.
END $$;
