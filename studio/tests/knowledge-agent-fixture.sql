\ir knowledge-agent-fixture-functions.sql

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
