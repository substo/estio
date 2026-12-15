-- Run after the Knowledge subject work-history migration on the disposable routing database.
BEGIN ISOLATION LEVEL READ COMMITTED;
CREATE TEMP TABLE subject_bin_perf_fixture (location_id text, actor text, subject uuid, stamp text, started timestamptz) ON COMMIT DROP;

DO $$
DECLARE
  loc text:='fixture-subject-bin-performance'; actor text:='fixture-bin-perf-owner';
  subject uuid; sibling uuid; topics uuid[]; job_ids uuid[]; review_ids uuid[];
  source uuid:=gen_random_uuid(); sidecar uuid:=gen_random_uuid();
  sample text:='The fictional reading room opens each Saturday.';
  unrelated_context jsonb;
BEGIN
  ASSERT current_setting('server_version_num')::integer / 10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  PERFORM studio.studio_create_substo_location(loc,'Synthetic subject Bin performance',actor);
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Reading room','blank','{}')->>'topicId')::uuid;
  sibling:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Community garden','blank','{}')->>'topicId')::uuid;
  PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Reading room '||n)
    FROM generate_series(1,3) n;
  SELECT array_agg(id ORDER BY depth,id) INTO topics FROM studio.studio_knowledge_topics WHERE (location_id,subject_id)=(loc,subject);

  INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES(loc,source,'reference','Synthetic transcript','{}');
  INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
    VALUES(loc,source,'{}',2300,0);
  INSERT INTO studio.studio_knowledge_source_unit_sidecars(location_id,id,source_id,transcription_id,payload)
    VALUES(loc,sidecar,source,'synthetic-transcript','{}');
  INSERT INTO studio.studio_knowledge_source_units(location_id,id,sidecar_id,source_id,transcription_id,unit_index,payload)
    SELECT loc,gen_random_uuid(),sidecar,source,'synthetic-transcript',n,
      jsonb_build_object('text',repeat(sample||n,60),'metadata',jsonb_build_object('segment',n))
    FROM generate_series(0,2299) n;

  WITH facts AS (
    INSERT INTO studio.studio_knowledge_statements(location_id,subject_id,topic_id,status,authority,payload,head_revision)
    SELECT loc,CASE WHEN n<=9 THEN subject ELSE sibling END,
      CASE WHEN n<=9 THEN topics[2+n%3] ELSE sibling END,'pending','internal',
      jsonb_build_object('fixtureIndex',n),1 FROM generate_series(1,300) n
    RETURNING id,payload
  )
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
    SELECT loc,id,1,sample,studio.studio_validate_revision_reading_levels(sample,
      studio.studio_knowledge_edit_levels(sample),ARRAY[md5(id||'1')::uuid],true,ARRAY[md5(id||'1')::uuid]),
      'Synthetic fixture','pending' FROM facts;
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,authority,relation)
    SELECT loc,id,1,md5(id||seq::text)::uuid,jsonb_build_object('quote',repeat(sample||seq,12)),'internal','supports'
    FROM studio.studio_knowledge_statements s
    CROSS JOIN LATERAL generate_series(1,CASE WHEN (s.payload->>'fixtureIndex')::int BETWEEN 7 AND 136 THEN 2 ELSE 1 END) seq
    WHERE s.location_id=loc;
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_citation_snapshots WHERE location_id=loc)=430;
  SET CONSTRAINTS ALL DEFERRED;

  INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename)
    SELECT loc,'fixture-media',loc||'/unrelated/'||n,'unrelated.jpg' FROM generate_series(1,806) n;
  WITH frames AS (
    INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256)
    SELECT loc,'fixture-media',loc||'/legacy-knowledge/evidence/'||e.evidence_id||'/'||repeat('a',64),
      'frame.jpg','image/jpeg',30,repeat('a',64)
    FROM studio.studio_knowledge_statement_evidence e WHERE e.location_id=loc
    RETURNING *
  )
  INSERT INTO studio.studio_knowledge_media_links(location_id,ref_kind,ref_id,frame_file,knowledge_source_digest,
    media_source_digest,bucket_id,sha256,byte_size,content_type,object_key,status,media_object_id,
    reserved_by_clerk_user_id,verified_by_clerk_user_id,verified_at)
  SELECT loc,'evidence',split_part(object_key,'/',4)::uuid,'frame.jpg',repeat('b',64),repeat('c',64),bucket_id,sha256,
    byte_size,content_type,object_key,'verified',id,actor,actor,now() FROM frames;

  SELECT jsonb_agg(jsonb_build_object('part',n,'attributes',jsonb_build_object(
    'text',repeat(sample,4)||' [t:invalid]','status','complete','detail',jsonb_build_array('synthetic','unrelated','background'))))
    INTO unrelated_context FROM generate_series(1,8) n;
  SELECT array_agg(gen_random_uuid()),array_agg(gen_random_uuid()) INTO job_ids,review_ids FROM generate_series(1,920);
  INSERT INTO studio.studio_jobs(id,location_id,kind,status,payload,result,finished_at)
    SELECT job_ids[n],loc,'studio.text_run','succeeded',
      jsonb_build_object('workflow','brand_profile','reviewId',review_ids[n],
        'snapshot',CASE WHEN n<=13 THEN jsonb_build_object('mode','knowledge_synthesis','topic',jsonb_build_object('id',topics[1+n%4]))
           ELSE jsonb_build_object('mode','brand_profile','notes',repeat(sample||n,15),'context',unrelated_context) END)
      || CASE WHEN n<=13 THEN jsonb_build_object('promptVersion','studio.knowledge-synthesize.v2','topicId',topics[1+n%4]) ELSE '{}' END,
      jsonb_build_object('content',repeat(sample||n,55)),
      now() FROM generate_series(1,920) n;
  INSERT INTO studio.studio_idea_reviews(id,location_id,request_id,created_by_clerk_user_id,actor_app,
    request,snapshot,prompt_version,job_id,workflow,result,execution_provider)
    SELECT review_ids[n],loc,j.id,actor,'substo','{}',j.payload->'snapshot',
      coalesce(j.payload->>'promptVersion','studio.brand-profile.v1'),j.id,'brand_profile',
      jsonb_build_object('content',repeat(sample||n,76)),'subscription'
    FROM generate_series(1,340) n JOIN studio.studio_jobs j ON j.id=job_ids[n];
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result)
    SELECT loc,gen_random_uuid(),jsonb_build_object('action','refreshBrief','topicId',sibling,'notes',repeat(sample||n,22)),
      jsonb_build_object('topicId',sibling)
    FROM generate_series(1,355) n;

  INSERT INTO subject_bin_perf_fixture(location_id,actor,subject) VALUES(loc,actor,subject);
END $$;

SET LOCAL statement_timeout='5s';
UPDATE subject_bin_perf_fixture SET started=clock_timestamp();

\timing on
\echo Subject Bin preview
DO $$
DECLARE f subject_bin_perf_fixture; preview jsonb;
BEGIN
  SELECT * INTO STRICT f FROM subject_bin_perf_fixture;
  preview:=studio.studio_preview_knowledge_subject_bin(f.location_id,'substo',f.actor,f.subject,'bin');
  ASSERT preview->'blockers'='[]',preview::text;
  ASSERT preview->'counts' @> '{"topics":3,"statements":9,"citations":12,"files":12}';
  UPDATE subject_bin_perf_fixture SET stamp=preview->>'stamp';
END $$;

\echo Subject Bin confirmation
DO $$
DECLARE f subject_bin_perf_fixture; result jsonb; archived jsonb;
BEGIN
  SELECT * INTO STRICT f FROM subject_bin_perf_fixture;
  result:=studio.studio_change_knowledge_subject_bin(f.location_id,'substo',f.actor,f.subject,'bin',f.stamp);
  ASSERT result->>'outcome'='ok',result::text;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  SELECT archive INTO STRICT archived FROM studio.studio_knowledge_subject_bin
    WHERE (location_id,subject_id)=(f.location_id,f.subject);
  ASSERT jsonb_array_length(archived->'studio.studio_jobs')=13;
  ASSERT jsonb_array_length(archived->'studio.studio_idea_reviews')=13;
  ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=f.location_id)=907;
  ASSERT (SELECT count(*) FROM studio.studio_media_objects WHERE location_id=f.location_id)=1224;
END $$;

\echo Subject Bin restore
DO $$
DECLARE f subject_bin_perf_fixture;
BEGIN
  SELECT * INTO STRICT f FROM subject_bin_perf_fixture;
  ASSERT studio.studio_restore_knowledge_subject_bin(f.location_id,'substo',f.actor,f.subject);
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=f.location_id)=920;
  ASSERT (SELECT count(*) FROM studio.studio_idea_reviews WHERE location_id=f.location_id)=340;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_citation_snapshots WHERE location_id=f.location_id)=430;
  ASSERT (SELECT count(*) FROM studio.studio_media_objects WHERE location_id=f.location_id)=1236;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_media_links WHERE location_id=f.location_id)=430;
  ASSERT clock_timestamp()-f.started<interval '10 seconds','Subject preview, confirmation and restore exceeded 10 seconds';
END $$;
ROLLBACK;
\timing off
