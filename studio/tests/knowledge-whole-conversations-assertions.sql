-- Whole conversations: a saved conversation is one extraction call, and the Mac may upload several whole conversations in one result.
DO $$
DECLARE loc text:='ac000000-0000-4000-8000-000000000071'; actor text:='whole-conv-owner'; source uuid:=gen_random_uuid(); plain uuid:=gen_random_uuid();
  device uuid; token text:=repeat('f',64); cmd jsonb; outline uuid; plan jsonb; body text:=''; spans jsonb:='[]'; entry text; n integer; claim jsonb; snap jsonb;
  spans_body text:='';
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Whole conversations',actor);
  device:=pg_temp.pair_text_device(loc,actor,'CURATECC',token);
  UPDATE studio.studio_devices SET report=report||'{"knowledgeOutlineVersion":2,"knowledgeCurationVersion":1,"knowledgeConversationsVersion":1,"knowledgeEvidenceVersion":2,"sourceAssistVersion":1}' WHERE id=device;
  FOR n IN 1..200 LOOP
    entry:='[Claude Code · abcdef12 · 2026-12-01T10:00:00.000Z · User]'||E'\n'||repeat('Owner decision word ',40);
    spans:=spans||jsonb_build_array(jsonb_build_object('timestamp','2026-12-01T10:00:00.000Z','role','user','start',length(body),'end',length(body)+length(entry)));
    body:=body||entry||E'\n\n';
  END LOOP;
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES
    (loc,source,'reference','Claude Code conversation',jsonb_build_object('description',body,'knowledgeWatch',jsonb_build_object('key','conversation:abcdef12'),
      'importEvidence',jsonb_build_object('sourceType','agent_conversations','conversation','abcdef12','conversationTurns',spans))),
    (loc,plain,'reference','Plain notes of the same size',jsonb_build_object('description',body));
  cmd:=jsonb_build_object('action','enqueueOutline','requestId',gen_random_uuid(),'sourceId',source,
    'expectedVersion',1,'inputId','description','mode','record_text','curationVersion',1,'provider','subscription','confirmSubscription',true);
  outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd)->>'outlineId')::uuid;
  SELECT o.plan INTO plan FROM studio.studio_knowledge_outlines o WHERE o.id=outline;
  ASSERT jsonb_array_length(plan)=1 AND (plan#>>'{0,count}')::integer=200, 'a whole conversation is one call: '||plan::text;
  claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"whole-mac","limit":1,"leaseSeconds":60,"textReady":true}')->0;
  snap:=claim#>'{payload,snapshot}';
  ASSERT octet_length(snap::text)>24000 AND jsonb_array_length(snap->'units')=200, 'the conversation snapshot carries every exchange';
  ASSERT snap->>'knowledgeConversationsVersion'='1';
  -- Other sources keep their small, bounded batches.
  cmd:=jsonb_build_object('action','enqueueOutline','requestId',gen_random_uuid(),'sourceId',plain,
    'expectedVersion',1,'inputId','description','mode','record_text','curationVersion',1,'provider','subscription','confirmSubscription',true);
  UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),lease_owner=NULL,lease_expires_at=NULL WHERE location_id=loc AND status IN ('queued','running');
  outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd)->>'outlineId')::uuid;
  SELECT o.plan INTO plan FROM studio.studio_knowledge_outlines o WHERE o.id=outline;
  ASSERT jsonb_array_length(plan)>1, 'non-conversation sources are still planned in small batches';
END $$;

DO $$
DECLARE loc text:='whole-conv-device'; owner text:='whole-conv-device-owner'; app text:='substo';
 rep jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,"knowledgeConversationsVersion":1,"knowledgeConversationCheckouts":["/Users/owner/Projects/Estio"]}';
 device uuid; subject uuid; watch uuid; input jsonb; token uuid; lease uuid; device_job uuid; completion jsonb; device_lease uuid; big jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Whole conversation upload',owner);
 device:=pg_temp.pair_route_device(loc,owner,'CNVDEVKR',repeat('7e',32),rep);
 UPDATE studio.studio_devices SET report=rep,seen_at=clock_timestamp() WHERE id=device;
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Substo','product',ARRAY['feature'])->>'topicId')::uuid;
 input:=jsonb_build_object('sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',false,
   'target',jsonb_build_object('repoPath','/Users/owner/Projects/Estio','agents',jsonb_build_array('claude_code'),'backfillDays','all'));
 watch:=(studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',input)->>'id')::uuid;
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',jsonb_build_object('id',watch,'subjectId',subject));
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 lease:=gen_random_uuid();
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='whole-hosted',lease_expires_at=clock_timestamp()+interval '10 minutes'
   WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 device_job:=(studio.studio_knowledge_watch_companion_job(loc,watch,token,lease,NULL,NULL)->>'id')::uuid;
 completion:=studio.studio_knowledge_repository_device_command(repeat('7e',32),app,'claim','{"workerId":"whole-device","leaseSeconds":90,"knowledgeRepositoryReady":true}');
 device_lease:=(completion#>>'{0,lease_token}')::uuid;
 ASSERT (completion#>>'{0,id}')::uuid=device_job;
 -- 800 KB is over the limit and is refused; 500 KB of whole exchanges is accepted.
 SELECT jsonb_build_object('turns',jsonb_agg(jsonb_build_object('agent','claude_code','conversation',repeat('a',32),'timestamp','2026-12-01T10:00:00.000Z','role','user','text',repeat('w',1000))),
   'positions','{}'::jsonb,'more',false,'redactions',0) INTO big FROM generate_series(1,800);
 BEGIN
   PERFORM studio.studio_knowledge_repository_device_command(repeat('7e',32),app,'complete',
     jsonb_build_object('jobId',device_job,'workerId','whole-device','leaseToken',device_lease,'result',big));
   RAISE EXCEPTION 'Oversized conversation result accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 SELECT jsonb_build_object('turns',jsonb_agg(jsonb_build_object('agent','claude_code','conversation',repeat('a',32),'timestamp','2026-12-01T10:00:00.000Z','role','user','text',repeat('w',1000))),
   'positions','{}'::jsonb,'more',false,'redactions',0) INTO big FROM generate_series(1,480);
 ASSERT studio.studio_knowledge_repository_device_command(repeat('7e',32),app,'complete',
   jsonb_build_object('jobId',device_job,'workerId','whole-device','leaseToken',device_lease,'result',big))='true'::jsonb;
 -- The saved conversation record holds the whole text (up to the 260 KB evidence limit).
 ASSERT (studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,'conversation:whole',repeat('a',64),'Claude Code conversation',
   jsonb_build_object('description',repeat('Whole exchange. ',14000),'importEvidence',jsonb_build_object('sourceType','agent_conversations','conversation','whole')),false)->>'id') IS NOT NULL;
END $$;
