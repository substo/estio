-- Library delete (preview, keep rules, Bin restore, purge) and search (full text, typos, scopes, timestamps, slides) against real SQL.
DO $$
DECLARE loc text:='asd-loc'; owner text:='asd-owner'; app text:='substo'; other text:='asd-intruder';
 video uuid:=gen_random_uuid(); video2 uuid:=gen_random_uuid(); channel uuid:=gen_random_uuid(); s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid();
 upload_id uuid:=gen_random_uuid(); shared_media uuid:=gen_random_uuid(); kept_file uuid:=gen_random_uuid();
 subject uuid; topic uuid; a1 uuid:=gen_random_uuid(); a2 uuid:=gen_random_uuid(); p1 uuid:=gen_random_uuid(); trn uuid:=gen_random_uuid();
 preview jsonb; res jsonb; n integer; plan jsonb; done boolean; sha text:=repeat('a',64);
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Library bin search',owner);
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Asd subject','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,app,owner,gen_random_uuid(),subject,subject,'Asd topic')->>'topicId')::uuid;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id) VALUES
  (loc,video,'reference','Quarterly pricing walkthrough',jsonb_build_object('platform','youtube','url','https://www.youtube.com/watch?v=abcdefghijk',
    'description','A tour of our subscription tiers and the annual discount.','aiSummary','The speaker explains tiered pricing and churn.',
    'transcript',E'[00:00:05] Welcome everyone to the quarterly review.\n[00:01:10] Today the main topic is pricing and the enterprise tier.\n[00:02:30] Churn dropped after the onboarding redesign.'),owner),
  (loc,video2,'reference','Unrelated cooking video',jsonb_build_object('description','Pasta and tomatoes.','transcript','[00:00:01] Boil the water first.'),owner),
  (loc,channel,'channel','Pricing Experts channel','{"url":"https://www.youtube.com/@pricingexperts"}',owner),
  (loc,s1,'content','Pricing explainer script',jsonb_build_object('script','Open with the enterprise pricing question, then show the discount.','stage','script'),owner),
  (loc,s2,'content','Teaser cut',jsonb_build_object('script','A short teaser.','stage','idea'),owner);
 INSERT INTO studio.studio_record_links(location_id,source_id,target_id) VALUES (loc,s1,video),(loc,s2,video),(loc,video2,channel);
 INSERT INTO studio.studio_video_transcriptions(location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status,frame_count)
  VALUES (loc,trn,video,'abcdefghijk','paste',app,owner,'asd-1','ready',2);
 INSERT INTO studio.studio_video_frames(location_id,transcription_id,frame_index,time_seconds,scene_start,scene_end,ocr_text,selection,sha256,byte_size,content_type,object_key,status) VALUES
  (loc,trn,0,12,10,20,'Enterprise plan: custom invoicing and SSO','scene',sha,100,'image/jpeg',loc||'/video-frames/'||trn||'/0-'||sha||'.jpg','pending'),
  (loc,trn,1,95,90,100,'Churn by cohort Q3','scene',sha,100,'image/jpeg',loc||'/video-frames/'||trn||'/1-'||sha||'.jpg','pending');
 -- Knowledge: a1 and p1 rest only on the video; a2 also has a second source.
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload) VALUES
  (loc,a1,video,topic,'approved','Enterprise pricing includes SSO.','{"kind":"claim"}'),
  (loc,a2,video,topic,'approved','Churn fell after onboarding changes.','{"kind":"claim"}'),
  (loc,p1,video,NULL,'pending','Annual billing gives a discount.','{"kind":"claim"}');
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload) VALUES
  (loc,gen_random_uuid(),a1,video,'{"quote":"main topic is pricing","start_sec":70,"end_sec":80}'),
  (loc,gen_random_uuid(),a2,video,'{"quote":"Churn dropped after the onboarding redesign.","start_sec":150,"end_sec":160}'),
  (loc,gen_random_uuid(),a2,video2,'{"quote":"Boil the water first."}'),
  (loc,gen_random_uuid(),p1,video,'{"quote":"annual discount","start_sec":20,"end_sec":30}');

 -- ===== Search =====
 res:=studio.studio_search(loc,app,owner,'pricing');
 ASSERT jsonb_array_length(res)>=3, res::text;
 ASSERT (res->0->>'title') IN ('Quarterly pricing walkthrough','Pricing Experts channel','Pricing explainer script'), res::text;
 -- A phrase from the transcript finds the timestamp.
 res:=studio.studio_search(loc,app,owner,'onboarding redesign',ARRAY['transcript']);
 ASSERT jsonb_array_length(res)=1 AND (res->0->>'recordId')::uuid=video AND res->0->'hits'->0->>'scope'='transcript', res::text;
 ASSERT (res->0->'hits'->0->>'atSeconds')::integer=5 AND position(chr(57344) IN res->0->'hits'->0->>'snippet')>0, res::text;
 -- A phrase from a slide finds the slide.
 res:=studio.studio_search(loc,app,owner,'custom invoicing',ARRAY['slide']);
 ASSERT jsonb_array_length(res)=1 AND (res->0->'hits'->0->>'slideIndex')::integer=0 AND (res->0->'hits'->0->>'atSeconds')::integer=12, res::text;
 -- Scope filter: title-only search does not return transcript-only matches; scripts live under their own kind.
 res:=studio.studio_search(loc,app,owner,'onboarding',ARRAY['title','description','summary']);
 ASSERT jsonb_array_length(res)=0, res::text;
 res:=studio.studio_search(loc,app,owner,'teaser',NULL,ARRAY['content']);
 ASSERT jsonb_array_length(res)=1 AND (res->0->>'recordId')::uuid=s2, res::text;
 res:=studio.studio_search(loc,app,owner,'pricing',NULL,ARRAY['channel']);
 ASSERT jsonb_array_length(res)=1 AND (res->0->>'recordId')::uuid=channel, res::text;
 -- Typos fall back to trigram word similarity.
 res:=studio.studio_search(loc,app,owner,'pricingg');
 ASSERT jsonb_array_length(res)>=1, 'typo: '||res::text;
 res:=studio.studio_search(loc,app,owner,'quarterley');
 ASSERT jsonb_array_length(res)>=1 AND bool_and((h->>'fuzzy')::boolean) FROM jsonb_array_elements(res->0->'hits') h, 'typo2';
 -- Date filter and unknown filters.
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'pricing',NULL,NULL,clock_timestamp()+interval '1 day'))=0;
 res:=studio.studio_search_platform(loc,app,owner,'pricing',NULL,NULL,NULL,false,30,'youtube');
 ASSERT jsonb_array_length(res)=2 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(res) hit WHERE hit->>'kind'='content'), res::text;
 ASSERT jsonb_array_length(studio.studio_search_platform(loc,app,owner,'pricing',NULL,NULL,NULL,false,30,'instagram'))=0;
 BEGIN PERFORM studio.studio_search(loc,app,owner,'x'); RAISE EXCEPTION 'short query accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
 BEGIN PERFORM studio.studio_search(loc,app,owner,'pricing',ARRAY['bogus']); RAISE EXCEPTION 'bad scope accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
 BEGIN PERFORM studio.studio_search(loc,app,other,'pricing'); RAISE EXCEPTION 'intruder searched'; EXCEPTION WHEN sqlstate '42501' OR sqlstate 'P0001' THEN NULL; END;
 -- Index stays in step with edits.
 UPDATE studio.studio_records SET payload=payload||'{"transcript":"[00:00:09] A brand new zebra sentence."}' WHERE location_id=loc AND id=video;
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'zebra'))=1 AND (studio.studio_search(loc,app,owner,'zebra')->0->'hits'->0->>'atSeconds')::integer=9;
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'redesign',ARRAY['transcript']))=0;
 UPDATE studio.studio_video_frames SET ocr_text='Rebuilt slide mentions kangaroo' WHERE location_id=loc AND transcription_id=trn AND frame_index=1;
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'kangaroo',ARRAY['slide']))=1 AND jsonb_array_length(studio.studio_search(loc,app,owner,'cohort',ARRAY['slide']))=0;
 UPDATE studio.studio_records SET payload=payload||'{"transcript":"[00:00:05] Welcome everyone to the quarterly review.\n[00:01:10] Today the main topic is pricing and the enterprise tier.\n[00:02:30] Churn dropped after the onboarding redesign."}' WHERE location_id=loc AND id=video;

 -- ===== Archive hides from search unless asked, via the existing record path =====
 PERFORM studio.studio_save_record(loc,video2,'reference','Unrelated cooking video','{"archived":true}',1,owner);
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'pasta'))=0;
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'pasta',NULL,NULL,NULL,true))=1;
 PERFORM studio.studio_save_record(loc,video2,'reference','Unrelated cooking video','{"archived":false}',2,owner);

 -- ===== Delete preview =====
 preview:=studio.studio_library_delete_preview(loc,app,owner,video);
 ASSERT preview->>'slides'='2' AND (preview#>>'{transcript,chars}')::integer>50 AND (preview->>'summary')::boolean, preview::text;
 ASSERT jsonb_array_length(preview->'scripts')=2, preview::text;
 ASSERT (preview#>>'{knowledge,points}')='3' AND (preview#>>'{knowledge,approved}')='2' AND (preview#>>'{knowledge,pending}')='1'
   AND (preview#>>'{knowledge,onlyThisApproved}')='1' AND (preview#>>'{knowledge,onlyThisPending}')='1' AND (preview#>>'{knowledge,excerpts}')::integer>=3, preview::text;
 ASSERT NOT (preview#>>'{processing,active}')::boolean;
 BEGIN PERFORM studio.studio_library_delete_preview(loc,app,other,video); RAISE EXCEPTION 'intruder previewed'; EXCEPTION WHEN sqlstate '42501' OR sqlstate 'P0001' THEN NULL; END;
 ASSERT studio.studio_library_delete_preview(loc,app,owner,s1) IS NULL, 'content is not a Library item';
 -- Active processing blocks delete.
 UPDATE studio.studio_video_transcriptions SET status='running' WHERE location_id=loc AND id=trn;
 BEGIN PERFORM studio.studio_library_delete(loc,app,owner,video); RAISE EXCEPTION 'deleted while processing'; EXCEPTION WHEN sqlstate 'LB001' THEN NULL; END;
 UPDATE studio.studio_video_transcriptions SET status='ready' WHERE location_id=loc AND id=trn;

 -- ===== Delete keeping one script and the Knowledge (defaults) =====
 ASSERT studio.studio_library_delete(loc,app,owner,video,ARRAY[s1],true);
 ASSERT (SELECT deleted_at IS NOT NULL AND archived AND bin_group=video FROM studio.studio_records WHERE location_id=loc AND id=video);
 ASSERT (SELECT deleted_at IS NULL FROM studio.studio_records WHERE location_id=loc AND id=s1), 'kept script was binned';
 ASSERT (SELECT deleted_at IS NOT NULL AND bin_group=video FROM studio.studio_records WHERE location_id=loc AND id=s2), 'script not binned';
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_insights WHERE location_id=loc AND status='approved')=2, 'Knowledge changed though kept';
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'pricing',NULL,ARRAY['reference']))=0, 'binned item still found';
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'teaser'))=0, 'binned script still found';
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'enterprise',NULL,ARRAY['content']))=1, 'kept script lost';
 ASSERT studio.studio_library_delete(loc,app,owner,video) IS NOT TRUE, 'second delete accepted';
 res:=studio.studio_list_bin(loc,app,owner);
 ASSERT jsonb_array_length(res)=1 AND res->0->>'kind'='library' AND (res->0->>'id')::uuid=video AND res->0->>'detail' LIKE '%1 script%', res::text;
 -- Restore brings the item and its script back, un-archived.
 ASSERT studio.studio_restore_bin_item(loc,app,owner,'library',video);
 ASSERT (SELECT deleted_at IS NULL AND NOT archived AND bin_group IS NULL FROM studio.studio_records WHERE location_id=loc AND id=video);
 ASSERT (SELECT deleted_at IS NULL AND bin_group IS NULL FROM studio.studio_records WHERE location_id=loc AND id=s2);
 ASSERT jsonb_array_length(studio.studio_list_bin(loc,app,owner))=0;
 ASSERT jsonb_array_length(studio.studio_search(loc,app,owner,'teaser'))=1;

 -- ===== Delete without keeping Knowledge: only points resting solely on the item are rejected; restore reverses it =====
 ASSERT studio.studio_library_delete(loc,app,owner,video,'{}',false);
 ASSERT (SELECT status FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=a1)='rejected';
 ASSERT (SELECT status FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=p1)='rejected';
 ASSERT (SELECT status FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=a2)='approved', 'a point with another source was rejected';
 ASSERT studio.studio_restore_bin_item(loc,app,owner,'library',video);
 ASSERT (SELECT status FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=a1)='approved';
 ASSERT (SELECT status FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=p1)='pending';
 ASSERT NOT (SELECT payload ? 'removedWithSource' FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=a1);
 -- A previously archived item comes back archived.
 PERFORM studio.studio_save_record(loc,channel,'channel','Pricing Experts channel','{"archived":true}',1,owner);
 ASSERT studio.studio_library_delete(loc,app,owner,channel);
 ASSERT studio.studio_restore_bin_item(loc,app,owner,'library',channel);
 ASSERT (SELECT archived FROM studio.studio_records WHERE location_id=loc AND id=channel);
 PERFORM studio.studio_save_record(loc,channel,'channel','Pricing Experts channel','{"archived":false}',2,owner);

 -- ===== Purge: files first (plan), rows second (finish); excerpts and citations survive =====
 ASSERT studio.studio_library_delete(loc,app,owner,video,ARRAY[s1],true);
 plan:=studio.studio_bin_purge_plan(clock_timestamp()+interval '1 day',50);
 ASSERT jsonb_array_length(plan)=1 AND plan->0->>'kind'='library' AND (plan->0->>'id')::uuid=video, plan::text;
 plan:=studio.studio_bin_purge_plan(clock_timestamp()-interval '1 day',50);
 ASSERT jsonb_array_length(plan)=0, 'purged inside retention';
 ASSERT NOT studio.studio_bin_purge_finish('library',loc,video,clock_timestamp()-interval '1 day'), 'purged inside retention';
 ASSERT studio.studio_bin_purge_finish('library',loc,video,clock_timestamp()+interval '1 day');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND id IN (video,s2)), 'rows remain';
 ASSERT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND id=s1), 'kept script was purged';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_video_frames WHERE location_id=loc AND transcription_id=trn);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_search_docs WHERE location_id=loc AND record_id IN (video,s2)), 'search rows remain';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_record_links WHERE location_id=loc AND target_id=video);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_insights WHERE location_id=loc AND status='approved')=2, 'approved Knowledge lost';
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_evidence e WHERE e.location_id=loc AND e.excerpt_id IS NOT NULL)=4, 'citations lost';
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id=loc AND x.content LIKE '%pricing%'), 'excerpt lost';
 ASSERT (SELECT bool_and(library_record_id IS NULL) FROM studio.studio_knowledge_subject_sources ss WHERE ss.location_id=loc AND ss.kind='library_item' AND ss.name='Quarterly pricing walkthrough'), 'excerpt source not marked removed';
 -- Existing Bin kinds still work.
 ASSERT studio.studio_bin_item(loc,app,owner,'content',s1);
 ASSERT jsonb_array_length(studio.studio_list_bin(loc,app,owner))=1;
 ASSERT studio.studio_restore_bin_item(loc,app,owner,'content',s1);
 BEGIN PERFORM studio.studio_bin_item(loc,app,owner,'library',video2); RAISE EXCEPTION 'generic bin accepted a Library item'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;

 -- ===== Delete forever from the Bin: files are planned, then the rows go; kept scripts stay =====
 ASSERT studio.studio_bin_item_plan(loc,app,owner,'library',video2) IS NULL, 'plan for an item not in the Bin';
 ASSERT NOT studio.studio_bin_finish_claimed_purge(loc,'library',video2), 'finish without a claim';
 INSERT INTO studio.studio_media_objects(id,location_id,bucket_id,object_key,original_filename)
  VALUES (shared_media,loc,'asd-bucket',loc||'/uploads/'||upload_id||'/original','shared.mp4');
 INSERT INTO studio.studio_uploads(id,location_id,record_id,original_filename,content_type,byte_size,bucket_id,object_key,status,media_object_id,uploaded_at,created_by_clerk_user_id)
  VALUES (upload_id,loc,video2,'shared.mp4','video/mp4',100,'asd-bucket',loc||'/uploads/'||upload_id||'/original','uploaded',shared_media,now(),owner);
 INSERT INTO studio.studio_legacy_files(id,location_id,record_id,payload,media_object_id) VALUES (kept_file,loc,s1,'{}',shared_media);
 plan:=studio.studio_library_begin_delete_forever(loc,app,owner,video2,'{}',true);
 ASSERT plan->>'kind'='library' AND (plan->>'id')::uuid=video2 AND jsonb_typeof(plan->'objects')='array', plan::text;
 BEGIN PERFORM studio.studio_bin_item_plan(loc,app,other,'library',video2); RAISE EXCEPTION 'intruder planned'; EXCEPTION WHEN sqlstate '42501' OR sqlstate 'P0001' THEN NULL; END;
 BEGIN PERFORM studio.studio_restore_bin_item(loc,app,owner,'library',video2); RAISE EXCEPTION 'restored during purge'; EXCEPTION WHEN sqlstate 'BN003' THEN NULL; END;
 ASSERT (studio.studio_list_bin(loc,app,owner)->0->>'purgeStarted')::boolean;
 ASSERT jsonb_array_length(studio.studio_bin_purge_candidates(clock_timestamp()-interval '30 days',50))=1;
 ASSERT jsonb_array_length(plan->'objects')=0, 'media shared with a kept record was planned for deletion';
 ASSERT studio.studio_bin_finish_claimed_purge(loc,'library',video2);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND id=video2), 'row remains after delete forever';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_search_docs WHERE location_id=loc AND record_id=video2);
 ASSERT NOT studio.studio_bin_finish_claimed_purge(loc,'library',video2), 'second forever accepted';
 -- Content pieces and uploads use the same path.
 ASSERT studio.studio_bin_item(loc,app,owner,'content',s1);
 plan:=studio.studio_bin_item_plan(loc,app,owner,'content',s1);
 ASSERT plan->'objects' @> jsonb_build_array(jsonb_build_object('bucket','asd-bucket','key',loc||'/uploads/'||upload_id||'/original')), 'orphaned owned object is missing from plan';
 ASSERT studio.studio_bin_finish_claimed_purge(loc,'content',s1);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND id=s1);
 RAISE NOTICE 'library bin and search assertions passed';
END $$;
