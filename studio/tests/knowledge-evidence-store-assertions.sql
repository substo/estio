-- 1. The migration converted the seeded old-style evidence (studio/tests/knowledge-evidence-store-seed.sql).
DO $$
DECLARE loc text:='evstore-loc'; subject uuid; topic uuid; watch uuid; r record; n integer; x studio.studio_knowledge_excerpts%rowtype; sr studio.studio_knowledge_subject_sources%rowtype;
 video uuid; resolved jsonb;
BEGIN
 SELECT id INTO STRICT subject FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject_id;
 SELECT id INTO STRICT topic FROM studio.studio_knowledge_topics WHERE location_id=loc AND parent_id=subject AND payload->>'name'='Evidence topic';
 SELECT id INTO STRICT watch FROM studio.studio_knowledge_watches WHERE location_id=loc;
 SELECT id INTO STRICT video FROM studio.studio_records WHERE location_id=loc AND title='Imported video';
 -- No evidence is a Library record any more; the owner's own import stays.
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=loc AND (payload ? 'knowledgeWatch' OR payload->>'origin' IN ('owner_statement','owner_authored','learn_project'))),
   'evidence records remain in the Library';
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc AND kind='reference')=1;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.library_summary');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_sources s WHERE s.location_id=loc AND s.id<>video);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_sources WHERE location_id=loc)=1;
 -- The watch has one named source.
 SELECT * INTO STRICT sr FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND watch_id=watch;
 ASSERT sr.kind='website' AND sr.name='vendor.example' AND sr.enabled AND sr.subject_id=subject AND sr.locator->>'url'='https://vendor.example/docs', sr::text;
 -- Identical conversation text merged into one excerpt that keeps the first record id; the other keeps its place and the run follows.
 SELECT count(*) INTO n FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='Alpha beta gamma conversation text.';
 ASSERT n=1,n::text;
 SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='Alpha beta gamma conversation text.';
 ASSERT x.position->>'thread'='abc' AND x.position->>'messageFrom'='2026-01-01T10:00:00Z' AND x.position->>'messageTo'='2026-01-02T11:00:00Z', x.position::text;
 ASSERT x.meta ? 'importEvidence' AND NOT x.meta ? 'aiSummary' AND NOT x.meta ? 'summaryStatus' AND x.meta->>'_title' LIKE 'Claude Code conversation %', x.meta::text;
 ASSERT x.source_id=(SELECT id FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND watch_id=watch);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_agent_intakes WHERE location_id=loc AND source_id=x.id)=1;
 ASSERT (SELECT count(DISTINCT e.excerpt_id)=1 AND bool_and(e.source_id=e.excerpt_id AND e.excerpt_id=x.id) FROM studio.studio_knowledge_evidence e
   JOIN studio.studio_knowledge_insights i ON i.location_id=e.location_id AND i.id=e.insight_id WHERE e.location_id=loc AND i.statement LIKE '%from%conversation%');
 ASSERT (SELECT bool_and(i.source_id=x.id) FROM studio.studio_knowledge_insights i WHERE i.location_id=loc AND i.statement LIKE '%from%conversation%');
 ASSERT (SELECT e.payload->>'source_version' FROM studio.studio_knowledge_evidence e WHERE e.location_id=loc AND e.payload->>'quote'='Alpha beta')='1';
 -- The owner statement lives under Pasted notes with the paste time.
 SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='The owner states that exports run nightly.';
 SELECT * INTO STRICT sr FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=x.source_id;
 ASSERT sr.kind='pasted_notes' AND sr.name='Pasted notes' AND x.position ? 'pastedAt' AND x.meta->>'origin'='owner_statement';
 -- Owner-authored citations: the same quote is one excerpt; the title is kept; path and line become the position.
 SELECT count(*) INTO n FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='The handbook is published yearly.';
 ASSERT n=1,n::text;
 SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='The handbook is published yearly.';
 ASSERT x.position->>'pathLine'='handbook.md:4' AND x.meta->>'_title'='Handbook', x::text;
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_evidence WHERE location_id=loc AND excerpt_id=x.id);
 ASSERT (SELECT bool_and(i.source_id=x.id) FROM studio.studio_knowledge_insights i WHERE i.location_id=loc AND i.statement IN ('Owners publish a handbook.','Handbook is yearly.'));
 -- Learn-project documents sit under one local project source and keep their Business profile / Owner answer title.
 SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='The product is a field notebook.';
 ASSERT x.meta->>'_title'='Business profile' AND x.position->>'pathLine'='profile:2' AND x.position->>'type'='profile', x::text;
 SELECT * INTO STRICT sr FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=x.source_id;
 ASSERT sr.kind='local_project' AND sr.name='Local project', sr::text;
 ASSERT (SELECT meta->>'_title'='Owner answer' FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='Growers answered that alerts matter.');
 -- The imported video is cited by reference: the quote and timestamps, never the item.
 SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts e WHERE e.location_id=loc AND e.id=(SELECT excerpt_id FROM studio.studio_knowledge_evidence WHERE location_id=loc AND source_id=video);
 ASSERT x.content='Say it at twelve seconds.' AND (x.position->>'recordId')::uuid=video AND (x.position->>'startSec')::numeric=12 AND (x.position->>'endSec')::numeric=20, x::text;
 SELECT * INTO STRICT sr FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND library_record_id=video;
 ASSERT sr.kind='library_item' AND sr.name='Imported video' AND x.source_id=sr.id, sr::text;
 ASSERT (SELECT source_id=video FROM studio.studio_knowledge_evidence WHERE location_id=loc AND excerpt_id=x.id);
 -- A pending proposal that named a learn record now names the subject source and still resolves to an excerpt.
 SELECT * INTO STRICT sr FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND kind='local_project' AND name='Local project';
 ASSERT (SELECT evidence_refs->0->>'sourceId' FROM studio.studio_knowledge_updates WHERE location_id=loc AND idempotency_key='evstore-update')=sr.id::text;
 resolved:=studio.studio_knowledge_update_evidence(loc,subject,(SELECT evidence_refs FROM studio.studio_knowledge_updates WHERE location_id=loc AND idempotency_key='evstore-update'));
 ASSERT (SELECT content='Pending learn quote.' AND meta->>'_title'='Local project' AND source_id=sr.id FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=(resolved->0->>'sourceId')::uuid),resolved::text;

 -- Approved takeaways and topics were not touched.
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_insights WHERE location_id=loc AND status='approved')=8;
END $$;

-- 2. Whole database: every citation has an excerpt, nothing points at a deleted record, no evidence is in the Library.
DO $$
BEGIN
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence WHERE excerpt_id IS NULL);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id=e.location_id AND x.id=e.excerpt_id));
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e WHERE NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id=e.location_id AND r.id=e.source_id)
   AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id=e.location_id AND x.id=e.source_id));
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i WHERE NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id=i.location_id AND r.id=i.source_id)
   AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id=i.location_id AND x.id=i.source_id));
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_records WHERE payload ? 'knowledgeWatch' OR payload->>'origin' IN ('owner_statement','owner_authored','learn_project')),(SELECT string_agg(location_id||' '||title||' '||(payload-'description')::text,E'\n') FROM studio.studio_records WHERE payload ? 'knowledgeWatch' OR payload->>'origin' IN ('owner_statement','owner_authored','learn_project'));
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_sources s WHERE NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id=s.location_id AND r.id=s.id));
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_intakes i WHERE NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id=i.location_id AND r.id=i.source_id)
   AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id=i.location_id AND x.id=i.source_id));
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_watches)=(SELECT count(*) FROM studio.studio_knowledge_subject_sources WHERE watch_id IS NOT NULL);
END $$;

-- 3. Immutable, deduplicated, and removed only by the prune.
DO $$
DECLARE loc text:='evstore-loc'; subject uuid; src uuid; a uuid; b uuid; cited uuid; staged uuid; gone uuid; kept_run uuid; removed integer; n integer; ins uuid:=gen_random_uuid(); topic uuid;
BEGIN
 SELECT id INTO STRICT subject FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject_id;
 SELECT id INTO STRICT topic FROM studio.studio_knowledge_topics WHERE location_id=loc AND parent_id=subject AND payload->>'name'='Evidence topic';
 src:=studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Pasted notes');
 ASSERT src=studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Pasted notes'),'sources are reused';
 a:=studio.studio_knowledge_save_excerpt(loc,subject,src,'Hash me once.','{"pastedAt":"2026-02-01"}','{}');
 b:=studio.studio_knowledge_save_excerpt(loc,subject,src,'Hash me once.','{"pastedAt":"2026-02-02"}','{}');
 ASSERT a=b,'the same text in a subject is one excerpt';
 ASSERT studio.studio_knowledge_save_excerpt(loc,subject,src,'Hash me once.','{}','{}',NULL,'other place')<>a,'a different place is a different excerpt';
 BEGIN UPDATE studio.studio_knowledge_excerpts SET content='changed' WHERE location_id=loc AND id=a; RAISE EXCEPTION 'excerpt updated';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN DELETE FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=a; RAISE EXCEPTION 'excerpt deleted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN INSERT INTO studio.studio_knowledge_excerpts(location_id,subject_id,source_id,content,content_hash) VALUES(loc,subject,src,'again',studio.studio_knowledge_content_hash('Hash me once.'));
   RAISE EXCEPTION 'duplicate hash accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 -- Prune: old and uncited goes; cited, staged-in-a-proposal and young excerpts stay.
 cited:=studio.studio_knowledge_save_excerpt(loc,subject,src,'Cited evidence.','{}','{}');
 staged:=studio.studio_knowledge_save_excerpt(loc,subject,src,'Evidence for an open proposal.','{}','{}');
 gone:=studio.studio_knowledge_save_excerpt(loc,subject,src,'Evidence nobody used.','{}','{}');
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority,valid_from)
 VALUES(loc,ins,cited,topic,'approved','Prune fixture takeaway.','{"kind":"claim"}','internal',clock_timestamp());
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority) VALUES(loc,gen_random_uuid(),ins,cited,'{"quote":"Cited evidence."}','internal');
 ASSERT (SELECT excerpt_id=cited AND source_id=cited FROM studio.studio_knowledge_evidence WHERE location_id=loc AND insight_id=ins),'a citation of an excerpt id points at it';
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,proposed_statement,proposed_kind,evidence_refs,reasoning,authority,status,idempotency_key)
 VALUES(loc,subject,topic,'add','Open proposal.','claim',jsonb_build_array(jsonb_build_object('sourceId',staged,'authority','internal','citation',jsonb_build_object('quote','x'))),'r','internal','staged','evstore-prune');
 ALTER TABLE studio.studio_knowledge_excerpts DISABLE TRIGGER studio_knowledge_excerpt_guard;
 UPDATE studio.studio_knowledge_excerpts SET created_at=clock_timestamp()-interval '40 days' WHERE location_id=loc AND id IN (cited,staged,gone);
 ALTER TABLE studio.studio_knowledge_excerpts ENABLE TRIGGER studio_knowledge_excerpt_guard;
 SELECT count(*) INTO n FROM studio.studio_knowledge_excerpts WHERE location_id=loc;
 removed:=studio.studio_knowledge_prune_excerpts(loc);
 ASSERT removed=1,removed::text;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=gone);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=cited);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=staged);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=a),'young excerpts stay';
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_excerpts WHERE location_id=loc)=n-1;
 BEGIN DELETE FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=cited; RAISE EXCEPTION 'direct delete allowed after prune';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 ASSERT NOT has_function_privilege('authenticated','studio.studio_knowledge_prune_excerpts(text,interval)','EXECUTE');
 ASSERT has_function_privilege('service_role','studio.studio_knowledge_prune_excerpts(text,interval)','EXECUTE');
END $$;

-- 4. Writers save excerpts and sources, never Library records, and nothing is queued for the Library summary.
DO $$
DECLARE loc text:='evstore-writers'; owner text:='evstore-writers-owner'; app text:='substo'; subject uuid; topic uuid; result jsonb; watch uuid; job_id uuid; token uuid; lease uuid;
 saved jsonb; again jsonb; ex uuid; records_before bigint; sums_before bigint; item text:='https://writers.example/docs'; patch jsonb; changed jsonb; intake uuid;
 shared jsonb; section uuid; chunk jsonb; ev uuid; input jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Evidence writers',owner);
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Writers','product',ARRAY['feature'])->>'topicId')::uuid;
 SELECT count(*) INTO records_before FROM studio.studio_records WHERE location_id=loc;
 -- Creating a watch creates its source, named from its target.
 result:=studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',jsonb_build_object('subjectId',subject,'sourceType','web_page',
   'target',jsonb_build_object('url',item),'authority','official','cadenceHours',6));
 watch:=(result->>'id')::uuid;
 input:=jsonb_build_object('subjectId',subject,'sourceType','web_page','target',jsonb_build_object('url',item),'authority','official','cadenceHours',6);
 ASSERT (SELECT count(*)=1 AND bool_and(kind='website' AND name='writers.example' AND enabled) FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND watch_id=watch);
 -- Watched evidence.
 SELECT studio.studio_queue_knowledge_watch(w) INTO STRICT job_id FROM studio.studio_knowledge_watches w WHERE w.location_id=loc AND w.id=watch;
 SELECT (payload->>'token')::uuid INTO STRICT token FROM studio.studio_jobs WHERE id=job_id;
 lease:=gen_random_uuid();
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='test-worker',lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE id=job_id;
 PERFORM studio.studio_begin_knowledge_watch(loc,watch,token,lease);
 patch:=jsonb_build_object('url',item,'description','Writers first edition.','platform','other','format','post','importEvidence',jsonb_build_object('method','knowledge_watch'));
 saved:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,repeat('a',64),'Docs',patch,false);
 ASSERT (saved->>'version')::integer=1;
 ex:=(saved->>'id')::uuid;
 ASSERT studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,repeat('a',64),'Docs',patch,false)=saved,'saving twice is one excerpt';
 ASSERT studio.studio_save_knowledge_watch_evidence('someone-else',watch,token,lease,item,repeat('a',64),'Docs',patch,false) IS NULL;
 ASSERT (SELECT content='Writers first edition.' AND meta#>>'{knowledgeWatch,key}'=item AND meta->>'_title'='Docs' FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=ex);
 -- A changed edition is new evidence; the old one stays until pruned.
 changed:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,item,repeat('b',64),'Docs',patch||'{"description":"Writers second edition."}',false);
 ASSERT changed->>'id'<>saved->>'id';
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND source_id=(SELECT id FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND watch_id=watch));
 BEGIN PERFORM studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,'k2',repeat('c',64),'Docs','{"url":"x"}',false); RAISE EXCEPTION 'evidence without text accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- The intake reads the excerpt through the shared loader and queues the same hosted job, with no Library summary.
 intake:=studio.studio_queue_knowledge_intake(loc,app,owner,ex,subject,watch,'official');
 ASSERT (SELECT payload->>'recordId'=ex::text AND payload->>'sourceUrl'=item FROM studio.studio_jobs WHERE id=intake);
 ASSERT studio.studio_queue_knowledge_intake(loc,app,owner,ex,subject,watch,'official')=intake;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_source_record(loc,ex))=1 AND (SELECT payload->>'description' FROM studio.studio_knowledge_source_record(loc,ex))='Writers first edition.';
 -- Owner-authored knowledge and the learn takeaway save excerpts too.
 result:=studio.studio_record_owner_knowledge(loc,app,owner,gen_random_uuid(),subject,'Owner topic',
   '[{"statement":"Owner one.","citations":[{"title":"Doc","quote":"Quote shared by two.","pathLine":"a.md:1"}]},{"statement":"Owner two.","citations":[{"title":"Doc","quote":"Quote shared by two."}]}]');
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='Quote shared by two.');
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_excerpts x ON x.location_id=e.location_id AND x.id=e.excerpt_id AND x.content='Quote shared by two.');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_sources WHERE location_id=loc);
 topic:=(result->>'topicId')::uuid;
 PERFORM studio.studio_record_learn_takeaway(loc,topic,app,owner,'Learned fact.','{"type":"profile","path":"p","pathLine":"p:1"}','feature');
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND content='Learned fact.' AND meta->>'_title'='Business profile');
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND kind='local_project');
 -- Nothing above touched the Library or queued a summary.
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=records_before,'a writer created a Library record';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.library_summary');
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_library_summary_requests WHERE location_id=loc);
 -- Readers: the owner sees citation text, the public reader never sees evidence.
 SELECT e.id INTO STRICT ev FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_insights i ON i.location_id=e.location_id AND i.id=e.insight_id
   WHERE e.location_id=loc AND i.statement='Owner one.';
 shared:=studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',topic),'owner');
 ASSERT shared ? 'evidenceRefs',shared::text;
 shared:=studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',topic),'public');
 ASSERT NOT shared ? 'evidenceRefs' AND NOT shared::text LIKE '%Quote shared by two%',shared::text;
 shared:=studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"Owner one"}','public');
 ASSERT NOT shared::text LIKE '%evidenceRefs%',shared::text;
 shared:=studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"Owner one"}','owner');
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'enable',input||jsonb_build_object('id',watch,'enabled',false));
 ASSERT (SELECT NOT enabled FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND watch_id=watch),'the source follows its watch';
 PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'enable',input||jsonb_build_object('id',watch,'enabled',true));
END $$;
