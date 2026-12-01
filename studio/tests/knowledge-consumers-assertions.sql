-- Real device admission, lease completion, extraction and Curator with fixed model output.
DO $$
DECLARE loc text:='consumers-location'; other text:='consumers-other-location'; actor text:='consumers-owner';
 device uuid; token text:=encode(sha256(convert_to(actor,'UTF8')),'hex');
 topic uuid; foreign_topic uuid; draft uuid:=gen_random_uuid(); source uuid:=gen_random_uuid();
 turn uuid:=gen_random_uuid(); evidence uuid:=gen_random_uuid(); takeaway uuid:=gen_random_uuid(); obsolete uuid:=gen_random_uuid();
 job uuid; video uuid; upload uuid:=gen_random_uuid(); media uuid:=gen_random_uuid(); intake uuid; outline uuid; curator uuid; task uuid; lease uuid:=gen_random_uuid();
 review studio.studio_idea_reviews%rowtype;
 args jsonb; found jsonb; snap jsonb; out jsonb; batch jsonb;
 route jsonb:='{"requested":{"kind":"device_codex","model":null},"candidates":[{"kind":"device_codex","model":null}]}';
 sources jsonb:='[{"url":"https://example.test/guide","title":"Export guide","quote":"Timeline markers can label an export chapter."}]';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Consumer fixture',actor);
 PERFORM studio.studio_create_substo_location(other,'Foreign fixture','foreign-owner');
 device:=pg_temp.pair_text_device(loc,actor,'CNSSMERR',token);
 UPDATE studio.studio_devices SET report=report||'{"studioAgentVersion":4,"knowledgeCurationVersion":1,"knowledgeOutlineVersion":2,"knowledgeCuratorVersion":1}' WHERE id=device;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES
 (loc,draft,'content','Promote Substo','{"stage":"idea","creation":{"schema":1,"stages":{},"brief":""}}'),
 (loc,source,'reference','Substo walkthrough','{"description":"Substo exports timeline chapters.","transcript":"Substo exports timeline chapters."}'),
 (other,source,'reference','Foreign source','{"description":"Foreign export."}');
 INSERT INTO studio.studio_record_links(location_id,source_id,target_id) VALUES(loc,draft,source);
 ASSERT studio.studio_our_business_context(loc) IS NULL;
 snap:=studio.studio_build_selected_text_snapshot(loc,jsonb_build_array(jsonb_build_object('id',draft,'version',1)),'','script_brief');
 ASSERT NOT snap ? 'ourBusiness';
 topic:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Substo','market',studio.studio_knowledge_lenses())->>'topicId')::uuid;
 foreign_topic:=(studio.studio_create_knowledge_subject(other,'substo','foreign-owner',gen_random_uuid(),'Substo','market',studio.studio_knowledge_lenses())->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_our_business(loc,'substo',actor,gen_random_uuid(),topic);
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES (loc,source,'{}',1,1),(other,source,'{}',1,1);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority) VALUES
 (loc,takeaway,source,topic,'approved','Substo exports chapters.','{"kind":"claim"}','feature','community'),
 (loc,obsolete,source,topic,'approved','Substo exports outdated chapters.','{"kind":"claim"}','feature','internal'),
 (other,takeaway,source,foreign_topic,'approved','Substo exports foreign chapters.','{"kind":"claim"}','feature','community');
 UPDATE studio.studio_knowledge_insights SET status='superseded',superseded_by=takeaway
 WHERE location_id=loc AND id=obsolete;
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,source_id,insight_id,payload) VALUES
 (loc,evidence,source,takeaway,'{"quote":"Substo exports timeline chapters.","source_version":1,"evidence_type":"text"}'),
 (other,evidence,source,takeaway,'{"quote":"Foreign export.","source_version":1,"evidence_type":"text"}');
 INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,cited_insight_ids) VALUES
 (loc,topic,'Exports with chapters','Substo gives creators a timeline.','See [t:'||takeaway||'] '||repeat('x',4000),ARRAY[takeaway]),
 (other,foreign_topic,'Foreign headline','Foreign summary','Foreign brief',ARRAY[takeaway]);

 found:=studio.studio_search_knowledge(loc,'export chapters',topic,'feature');
 ASSERT found#>>'{layers,0,headline}'='Exports with chapters', found::text;
 ASSERT found#>>'{takeaways,0,id}'=takeaway::text AND found#>>'{takeaways,0,authority}'='community'
   AND found#>>'{takeaways,0,unverified}'='true' AND jsonb_array_length(found->'takeaways')=1, found::text;
 ASSERT NOT found::text ~ 'Foreign';
 ASSERT studio.studio_search_knowledge(loc,'export chapters',topic,'pricing')->'takeaways'='[]';
 ASSERT studio.studio_search_knowledge(loc,'export chapters',foreign_topic,NULL)='{"layers":[],"takeaways":[]}';
 snap:=studio.studio_build_selected_text_snapshot(loc,jsonb_build_array(jsonb_build_object('id',draft,'version',1)),'','script_brief');
 ASSERT snap#>>'{ourBusiness,summary}'='Substo gives creators a timeline.';
 ASSERT char_length(snap#>>'{ourBusiness,brief}')=2500 AND snap#>>'{ourBusiness,brief}' NOT LIKE '%[t:%'
    AND position(takeaway::text IN snap#>>'{ourBusiness,brief}')>0;
 ASSERT studio.studio_our_business_context(other) IS NULL;

 PERFORM studio.studio_agent_begin_scoped_turn(loc,'substo',actor,draft,turn,'Promote Substo exports','subscription',-1,NULL,ARRAY[]::uuid[],'internal_and_web');
 BEGIN
   PERFORM studio.studio_agent_begin_scoped_turn(loc,'substo',actor,draft,turn,'Promote Substo exports','subscription',-1,NULL,ARRAY[]::uuid[],'internal');
   RAISE EXCEPTION 'Scope changed on retry';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 args:=jsonb_build_object('requestId',gen_random_uuid(),'provider','location_order','focus','','route',route,'researchScope','internal_and_web',
   'ideas',jsonb_build_array(jsonb_build_object('id',draft,'version',1,'agent',jsonb_build_object('turnId',turn,'round',1))));
 BEGIN
   PERFORM studio.studio_enqueue_routed_text_run(loc,'substo',actor,'script_brief',args);
   RAISE EXCEPTION 'Old companion accepted web research';
 EXCEPTION WHEN SQLSTATE 'P2020' OR SQLSTATE 'KW006' THEN NULL; END;
 BEGIN
   PERFORM studio.studio_enqueue_routed_text_run(loc,'substo',actor,'script_brief',jsonb_set(args,'{route,candidates,0,kind}','"openai_key"'));
   RAISE EXCEPTION 'Paid API accepted web research';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 UPDATE studio.studio_devices SET report=report||'{"knowledgeWebResearchVersion":1}' WHERE id=device;
 job:=(studio.studio_enqueue_routed_text_run(loc,'substo',actor,'script_brief',args)->>'jobId')::uuid;
 SELECT snapshot INTO STRICT snap FROM studio.studio_idea_reviews WHERE job_id=job AND prompt_version='studio.agent.v5';
 ASSERT snap->>'researchScope'='internal_and_web' AND snap->>'researchSubjectId'=topic::text;
 PERFORM pg_temp.lease_curator_fixture(job,lease);
 out:='{"step":"tool","tool":{"name":"read_topic_brief","query":null,"sourceId":null,"offset":null,"stage":null,"skill":null,"subjectId":null,"lens":null,"topicId":null},"reply":null,"choices":[],"proposals":[],"decisions":[],"plan":[],"research":null}';
 BEGIN
   PERFORM studio.studio_validate_text_run_result('script_brief',out,snap);
   RAISE EXCEPTION 'Missing topic ID accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 out:=jsonb_set(out,'{tool,topicId}',to_jsonb(topic));
 PERFORM studio.studio_validate_text_run_result('script_brief',out,snap);
 ASSERT studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','curator-fixture','jobId',job,'leaseToken',lease,
   'result',jsonb_build_object('output',out,'provider','codex','model','native-default','webSources',sources)))='true';
 ASSERT (SELECT result->'webSources'=sources FROM studio.studio_jobs WHERE id=job);
 SELECT id INTO STRICT intake FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.import_knowledge'
   AND payload->>'subjectId'=topic::text AND NOT payload ? 'watchId';
 ASSERT (SELECT payload->>'authority'='community' FROM studio.studio_jobs WHERE id=intake);
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc);

 PERFORM pg_temp.lease_curator_fixture(intake,lease);
 outline:=(studio.studio_start_import_knowledge(intake,'curator-fixture',lease)->>'outlineId')::uuid;
 SELECT * INTO STRICT review FROM studio.studio_curator_outline_batches(loc,outline);
 PERFORM pg_temp.lease_curator_fixture(review.job_id,lease);
 out:=jsonb_build_object('findings',jsonb_build_array(jsonb_build_object('kind','claim','unitId',review.snapshot#>>'{units,0,id}',
  'statement',sources#>>'{0,quote}','quote',sources#>>'{0,quote}','suggestedTopic','Exports','topicPath','["Exports"]'::jsonb,
  'curation','{"featured":false,"use":"Describe exports","basis":"speaker_claim","equivalentPoint":null}'::jsonb)));
 ASSERT studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','curator-fixture','jobId',review.job_id,'leaseToken',lease,
   'result',jsonb_build_object('output',out,'provider','codex','model','native-default')))='true';
 SELECT id INTO STRICT curator FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_curate' AND payload->>'outlineId'=outline::text;
 PERFORM pg_temp.lease_curator_fixture(curator,lease);
 snap:=studio.studio_prepare_knowledge_curator(curator,'curator-fixture',lease)->'snapshot';
 batch:=jsonb_build_array(snap);
 ASSERT studio.studio_admit_knowledge_curator_batches(curator,'curator-fixture',lease,batch,route)=1;
 SELECT * INTO STRICT review FROM studio.studio_idea_reviews WHERE location_id=loc AND prompt_version='studio.knowledge-curate.v1';
 PERFORM pg_temp.lease_curator_fixture(review.job_id,lease);
 out:=jsonb_build_object('decisions',jsonb_build_array(jsonb_build_object('finding_id',snap#>>'{findings,0,id}',
  'candidate_id',NULL,'topic_path','["Exports"]'::jsonb,'lens','feature','action','add','entities','[]'::jsonb,'reasoning','A distinct cited claim.')));
 ASSERT studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','curator-fixture','jobId',review.job_id,'leaseToken',lease,
   'result',jsonb_build_object('output',out,'provider','codex','model','native-default')))='true';
 SELECT id INTO STRICT task FROM studio.studio_jobs WHERE location_id=loc AND payload->>'curatorReviewId'=review.id::text;
 PERFORM pg_temp.lease_curator_fixture(task,lease);
 ASSERT studio.studio_save_knowledge_curator(task,'curator-fixture',lease,ARRAY[snap#>>'{findings,0,id}']) @> '{"inserted":1,"autoApplied":0}';
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND subject_id=topic
  AND status='proposed' AND evidence_refs#>>'{0,citation,quote}'=sources#>>'{0,quote}');

 UPDATE studio.studio_records SET payload=payload||'{"script":"Substo exports timeline chapters."}' WHERE id=draft AND location_id=loc;
 INSERT INTO studio.studio_media_objects(id,location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
 VALUES(media,loc,'studio-test-bucket',loc||'/uploads/'||upload||'/original','shot.mp4','video/mp4',5000,repeat('1',64),actor);
 INSERT INTO studio.studio_uploads(id,location_id,record_id,original_filename,content_type,byte_size,bucket_id,object_key,status,media_object_id,uploaded_at,created_by_clerk_user_id)
 VALUES(upload,loc,draft,'shot.mp4','video/mp4',5000,'studio-test-bucket',loc||'/uploads/'||upload||'/original','uploaded',media,now(),actor);
 UPDATE studio.studio_devices SET report=(report-'knowledgeWebResearchVersion')||'{"handlers":["studio.text_run","studio.video_assemble"],"videoAssembly":{"ready":true},"claude":{"ready":true,"loginMethod":"claudeai"}}',
    seen_at=clock_timestamp(),
    allowed_kinds=CASE WHEN 'studio.video_assemble'=ANY(allowed_kinds) THEN allowed_kinds ELSE array_append(allowed_kinds,'studio.video_assemble') END
    WHERE id=device;
 BEGIN
   PERFORM studio.studio_request_video_assembly(loc,'substo',actor,draft,'{"researchScope":"internal_and_web"}');
   RAISE EXCEPTION 'Old companion accepted video research';
 EXCEPTION WHEN SQLSTATE 'KW006' THEN NULL; END;
 UPDATE studio.studio_devices SET report=report||'{"knowledgeWebResearchVersion":1}' WHERE id=device;
 video:=(studio.studio_request_video_assembly(loc,'substo',actor,draft,'{"researchScope":"internal_and_web"}')->>'jobId')::uuid;
 ASSERT (SELECT device_id=device AND payload->>'briefVersion'='2' AND payload->>'researchScope'='internal_and_web'
   AND payload->>'researchSubjectId'=topic::text AND char_length(payload#>>'{ourBusiness,brief}')=2500
   FROM studio.studio_jobs WHERE id=video);
END $$;
