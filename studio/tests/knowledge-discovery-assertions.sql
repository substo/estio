DO $$
DECLARE
 loc text:='discovery-fixture'; foreign_loc text:='discovery-foreign'; actor text:='discovery-owner';
 subject uuid; foreign_subject uuid; device uuid; job uuid; req uuid:=gen_random_uuid(); watch uuid;
 token text:=repeat('d7',32); result jsonb; claimed jsonb; body jsonb; item jsonb; source_url text; decision text;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Discovery fixture',actor);
 PERFORM studio.studio_create_substo_location(foreign_loc,'Other fixture','other-owner');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Discovery subject','platform',ARRAY['offer'])->>'topicId')::uuid;
 foreign_subject:=(studio.studio_create_knowledge_subject(foreign_loc,'substo','other-owner',gen_random_uuid(),'Other subject','platform',ARRAY['offer'])->>'topicId')::uuid;
 device:=pg_temp.pair_text_device(loc,actor,'DSCVRYYY',token);
 ASSERT studio.studio_request_knowledge_discovery(loc,'substo',actor,subject,req)->>'outcome'='route_unavailable';
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeDiscoveryVersion":1,"deviceAiRouteVersion":1,"handlers":["studio.text_run","studio.knowledge_discover"],"capacity":{"codex":true}}' WHERE id=device;
 result:=studio.studio_request_knowledge_discovery(loc,'substo',actor,subject,req);
 ASSERT result->>'outcome'='queued', result::text;
 job:=(result->>'jobId')::uuid;
 ASSERT studio.studio_request_knowledge_discovery(loc,'substo',actor,subject,req)=result;
 ASSERT studio.studio_request_knowledge_discovery(loc,'substo',actor,subject,gen_random_uuid())->>'outcome'='already_queued';
 ASSERT (SELECT device_id=device AND execution_target='device' AND payload#>>'{snapshot,name}'='Discovery subject'
   AND payload->>'promptVersion'='studio.knowledge-discover.v1' FROM studio.studio_jobs WHERE id=job);
 claimed:=studio.studio_knowledge_discovery_device_command(token,'substo','claim','{"workerId":"fixture-discovery","limit":1,"leaseSeconds":90,"knowledgeDiscoveryReady":true}');
 ASSERT claimed#>>'{0,id}'=job::text, claimed::text;
 item:='{"platform":"website","url":"https://example.com/updates","title":"Updates","whyRelevant":"Release notes","sampleEvidence":{"url":"https://example.com/updates","quote":"Changes every week"},"authority":"official","sourceType":"web_page"}';
 body:=jsonb_build_object('workerId','fixture-discovery','jobId',job,'leaseToken',claimed#>>'{0,lease_token}',
   'result',jsonb_build_object('provider','codex','model','native-default','sources',jsonb_build_array(item)));
 ASSERT studio.studio_knowledge_discovery_device_command(token,'substo','complete',jsonb_set(body,'{leaseToken}',to_jsonb(gen_random_uuid())))='false';
 ASSERT studio.studio_knowledge_discovery_device_command(token,'substo','complete',body)='true';
 ASSERT studio.studio_knowledge_discovery_device_command(token,'substo','complete',body)='false';
 ASSERT (SELECT j.status='succeeded' AND j.result->>'added'='1' FROM studio.studio_jobs j WHERE j.id=job);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND discovered_by_job_id=job);

 FOREACH decision IN ARRAY ARRAY['auto','ask','dismiss','reference'] LOOP
   source_url:='https://example.com/'||decision;
   item:=jsonb_set(item,'{url}',to_jsonb(source_url));
   IF decision='reference' THEN item:=item||'{"platform":"forum","sourceType":null}'; END IF;
   ASSERT studio.studio_record_knowledge_suggestions(loc,subject,NULL,jsonb_build_array(item,item))=1;
   SELECT id INTO STRICT watch FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND subject_id=subject AND url=source_url;
   BEGIN
     PERFORM studio.studio_knowledge_suggestion_command(foreign_loc,'substo','other-owner',gen_random_uuid(),foreign_subject,decision,jsonb_build_object('id',watch));
     RAISE EXCEPTION 'A foreign Location could decide a suggestion';
   EXCEPTION WHEN no_data_found THEN NULL; END;
   req:=gen_random_uuid();
   result:=studio.studio_knowledge_suggestion_command(loc,'substo',actor,req,subject,decision,jsonb_build_object('id',watch));
   ASSERT studio.studio_knowledge_suggestion_command(loc,'substo',actor,req,subject,decision,jsonb_build_object('id',watch))=result;
   IF decision IN ('auto','ask') THEN
     ASSERT result->>'status'='accepted';
     ASSERT (SELECT trust_auto_apply=(decision='auto') AND authority='official' AND subject_id=subject
       FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=(result->>'watchId')::uuid);
     DELETE FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND id=watch;
   ELSE
     ASSERT result->>'status'=CASE WHEN decision='dismiss' THEN 'dismissed' ELSE 'saved_reference' END;
     ASSERT result->>'watchId' IS NULL;
   END IF;
   ASSERT studio.studio_record_knowledge_suggestions(loc,subject,NULL,jsonb_build_array(
     jsonb_set(item,'{url}',to_jsonb('http://www.example.com/'||decision||'/#evidence'))))=0;
 END LOOP;
 ASSERT studio.studio_record_knowledge_suggestions(foreign_loc,foreign_subject,NULL,jsonb_build_array(item))=1;

 item:=item||jsonb_build_object('platform','youtube','sourceType','youtube_channel','handle','@platformworkflows',
   'url','https://www.youtube.com/channel/UC'||repeat('V',22));
 ASSERT studio.studio_record_knowledge_suggestions(loc,subject,NULL,jsonb_build_array(item))=1;
 SELECT id INTO STRICT watch FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND platform='youtube';
 result:=studio.studio_knowledge_suggestion_command(loc,'substo',actor,gen_random_uuid(),subject,'ask',jsonb_build_object('id',watch));
 ASSERT (SELECT source_type='youtube_channel' AND trust_auto_apply=false AND target->>'channelId'='UC'||repeat('V',22)
   FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=(result->>'watchId')::uuid);
 DELETE FROM studio.studio_knowledge_source_suggestions WHERE location_id=loc AND id=watch;
 ASSERT studio.studio_record_knowledge_suggestions(loc,subject,NULL,jsonb_build_array(item))=0;

 PERFORM studio.studio_knowledge_suggestion_command(loc,'substo',actor,gen_random_uuid(),subject,'weekly','{"enabled":false}');
 UPDATE studio.studio_knowledge_topics SET discovery_due_at=clock_timestamp()-interval '1 second' WHERE id=subject;
 ASSERT studio.studio_request_knowledge_discovery(loc,'substo',actor,subject,NULL)->>'outcome'='not_due';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_due_knowledge_discovery(25) d WHERE d.subject_id=subject);
 FOR i IN 1..27 LOOP
   watch:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Discovery bounded '||i,'platform',ARRAY['offer'])->>'topicId')::uuid;
   UPDATE studio.studio_knowledge_topics SET discovery_due_at=clock_timestamp()-interval '1 day' WHERE id=watch;
 END LOOP;
 ASSERT (SELECT count(*)=25 FROM studio.studio_due_knowledge_discovery(500));
 ASSERT (SELECT count(*)=3 FROM studio.studio_due_knowledge_discovery(3));
 BEGIN
   PERFORM studio.studio_request_knowledge_discovery(loc,'substo','other-owner',watch,NULL);
   RAISE EXCEPTION 'A foreign account could run weekly Discovery';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT studio.studio_request_knowledge_discovery(loc,'substo',actor,watch,NULL)->>'outcome'='queued';
 ASSERT studio.studio_request_knowledge_discovery(loc,'substo',actor,watch,NULL)->>'outcome'='not_due';
END $$;
