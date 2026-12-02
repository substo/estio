-- Living-code results between 64 KB and 115 KB are stored; larger ones are refused.
DO $$
DECLARE loc text:='code-result-size'; owner text:='code-result-size-owner'; app text:='substo';
 rep jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,"knowledgeCodeVersion":1,"knowledgeConversationCheckouts":["/Users/owner/Projects/Estio"]}';
 device uuid; subject uuid; watch uuid; input jsonb; token uuid; lease uuid; device_lease uuid; device_job uuid; claim jsonb; sc text:=repeat('d',40);
 small jsonb; big jsonb; huge jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Code result size',owner);
 device:=pg_temp.pair_route_device(loc,owner,'CRSDEVKR',repeat('5b',32),rep);
 UPDATE studio.studio_devices SET report=rep,seen_at=clock_timestamp() WHERE id=device;
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Substo','product',ARRAY['feature'])->>'topicId')::uuid;
 input:=jsonb_build_object('sourceType','code_changes','subjectId',subject,'authority','internal','cadenceHours',24,
   'target','{"repoPath":"/Users/owner/Projects/Estio","ref":"release/studio-go-live","backfill":"all"}'::jsonb);
 watch:=(studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',input)->>'id')::uuid;
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'run',jsonb_build_object('id',watch,'subjectId',subject));
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 lease:=gen_random_uuid();
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='size-hosted',lease_expires_at=clock_timestamp()+interval '10 minutes'
   WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 device_job:=(studio.studio_knowledge_watch_companion_job(loc,watch,token,lease,NULL,NULL)->>'id')::uuid;
 claim:=studio.studio_knowledge_repository_device_command(repeat('5b',32),app,'claim','{"workerId":"size-device","leaseSeconds":90,"knowledgeRepositoryReady":true}');
 ASSERT (claim#>>'{0,id}')::uuid=device_job;
 device_lease:=(claim#>>'{0,lease_token}')::uuid;
 -- Padding lives in a change subject, so the result keeps the code shape.
 SELECT jsonb_build_object('codeChanges',true,'commit',sc,'committedAt','2026-12-01T10:00:00Z','ref','release/studio-go-live',
   'features','[]'::jsonb,'removed','[]'::jsonb,'more',false,
   'changes',jsonb_build_array(jsonb_build_object('sha',sc,'at','2026-12-01T10:00:00Z','subject',repeat('x',n)))) INTO small FROM (SELECT 100000 n) s;
 SELECT jsonb_set(small,'{changes,0,subject}',to_jsonb(repeat('x',120000))) INTO huge;
 ASSERT octet_length(small::text) BETWEEN 90000 AND 110000 AND octet_length(huge::text)>115000;
 BEGIN
   PERFORM studio.studio_knowledge_repository_device_command(repeat('5b',32),app,'complete',
     jsonb_build_object('jobId',device_job,'workerId','size-device','leaseToken',device_lease,'result',huge));
   RAISE EXCEPTION 'Oversized code result accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 -- The table constraint itself refuses it too.
 BEGIN
   UPDATE studio.studio_jobs SET result=huge WHERE id=device_job;
   RAISE EXCEPTION 'Oversized code result stored';
 EXCEPTION WHEN check_violation THEN NULL; END;
 ASSERT studio.studio_knowledge_repository_device_command(repeat('5b',32),app,'complete',
   jsonb_build_object('jobId',device_job,'workerId','size-device','leaseToken',device_lease,'result',small))='true'::jsonb;
 ASSERT (SELECT octet_length(result::text)>65536 FROM studio.studio_jobs WHERE id=device_job);
END $$;
