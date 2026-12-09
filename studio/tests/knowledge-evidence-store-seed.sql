-- Old-style evidence, as the previous release wrote it: Library records for pasted notes, watched evidence and project documents,
-- with citations that point at them. The evidence-store migration runs next and the assertions check the conversion.
DO $$
DECLARE loc text:='evstore-loc'; owner text:='evstore-owner'; app text:='substo';
 subject uuid; topic uuid; watch uuid; watch_result jsonb; r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); r3 uuid:=gen_random_uuid();
 stmt uuid:=gen_random_uuid(); video uuid:=gen_random_uuid(); t1 uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); t3 uuid:=gen_random_uuid();
 t4 uuid:=gen_random_uuid(); tv uuid:=gen_random_uuid(); learn uuid; job uuid; upd uuid:=gen_random_uuid();
 turns jsonb:='[{"timestamp":"2026-01-01T10:00:00Z","role":"user","start":0,"end":10},{"timestamp":"2026-01-02T11:00:00Z","role":"assistant","start":12,"end":30}]';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Evidence store',owner);
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Evidence subject','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,app,owner,gen_random_uuid(),subject,subject,'Evidence topic')->>'topicId')::uuid;
 watch_result:=studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',jsonb_build_object('subjectId',subject,
   'sourceType','web_page','target',jsonb_build_object('url','https://vendor.example/docs'),'authority','official','cadenceHours',6));
 watch:=(watch_result->>'id')::uuid;
 -- Two copies of the same conversation text under different keys, and one different excerpt.
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id) VALUES
  (loc,r1,'reference','Claude Code conversation one',jsonb_build_object('description','Alpha beta gamma conversation text.','platform','other','format','post',
    'aiSummary','A wasted summary','summaryStatus','done','summaryModel','m',
    'knowledgeWatch',jsonb_build_object('id',watch,'key','conversation:abc:1','fingerprint',repeat('a',64)),
    'importEvidence',jsonb_build_object('method','knowledge_watch','sourceType','agent_conversations','agent','claude_code','conversation','abc',
      'conversationTurns',turns)),owner),
  (loc,r2,'reference','Claude Code conversation two',jsonb_build_object('description','Alpha beta gamma conversation text.','platform','other','format','post',
    'knowledgeWatch',jsonb_build_object('id',watch,'key','conversation:abc:2','fingerprint',repeat('a',64)),
    'importEvidence',jsonb_build_object('method','knowledge_watch','sourceType','agent_conversations','agent','claude_code','conversation','abc',
      'conversationTurns',turns)),owner),
  (loc,r3,'reference','Docs page',jsonb_build_object('description','Delta epsilon docs page.','url','https://vendor.example/docs',
    'knowledgeWatch',jsonb_build_object('id',watch,'key','https://vendor.example/docs','fingerprint',repeat('b',64)),
    'importEvidence',jsonb_build_object('method','knowledge_watch','sourceUrl','https://vendor.example/docs')),owner),
  (loc,stmt,'reference','Knowledge note',jsonb_build_object('origin','owner_statement','description','The owner states that exports run nightly.',
    'importEvidence',jsonb_build_object('method','owner_chat_statement','authority','internal','subjectId',subject,'topicId',topic,'turnId',gen_random_uuid())),owner);
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
 SELECT loc,id,jsonb_build_object('id',id,'title',title),1,1 FROM studio.studio_records WHERE location_id=loc AND id IN (r1,r2,r3,stmt);
 -- Approved takeaways citing them.
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority,valid_from) VALUES
  (loc,t1,r1,topic,'approved','The first takeaway from a conversation.','{"kind":"claim"}','internal',clock_timestamp()),
  (loc,t2,r2,topic,'approved','The second takeaway from the same conversation.','{"kind":"claim"}','internal',clock_timestamp()),
  (loc,t3,r3,topic,'approved','The docs say delta.','{"kind":"claim"}','official',clock_timestamp()),
  (loc,t4,stmt,topic,'approved','Exports run nightly.','{"kind":"claim"}','internal',clock_timestamp());
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority) VALUES
  (loc,gen_random_uuid(),t1,r1,'{"quote":"Alpha beta","source_version":1}','internal'),
  (loc,gen_random_uuid(),t2,r2,'{"quote":"gamma conversation","source_version":1}','internal'),
  (loc,gen_random_uuid(),t3,r3,'{"quote":"Delta epsilon docs page."}','official'),
  (loc,gen_random_uuid(),t4,stmt,'{"quote":"exports run nightly"}','internal');
 -- Project documents and owner-authored takeaways written through the old functions (same quote twice).
 PERFORM studio.studio_record_owner_knowledge(loc,app,owner,gen_random_uuid(),subject,'Owner pages',
   '[{"statement":"Owners publish a handbook.","citations":[{"title":"Handbook","quote":"The handbook is published yearly.","pathLine":"handbook.md:4"}]},
     {"statement":"Handbook is yearly.","citations":[{"title":"Handbook","quote":"The handbook is published yearly.","pathLine":"handbook.md:4"}]}]');
 PERFORM studio.studio_record_learn_takeaway(loc,topic,app,owner,'The product is a field notebook.','{"type":"profile","path":"profile","pathLine":"profile:2"}','feature');
 PERFORM studio.studio_record_learn_takeaway(loc,topic,app,owner,'Growers answered that alerts matter.','{"owner_answer":true}','feature');
 -- An imported Library video stays in the Library; its citation gets a reference excerpt.
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(loc,video,'reference','Imported video','{"platform":"youtube","url":"https://www.youtube.com/watch?v=abcdefghijk"}',owner);
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
 VALUES(loc,video,jsonb_build_object('id',video,'title','Imported video'),1,1);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload) VALUES(loc,tv,video,NULL,'pending','A video claim.','{"kind":"claim"}');
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload) VALUES
  (loc,gen_random_uuid(),tv,video,'{"quote":"Say it at twelve seconds.","start_sec":12,"end_sec":20}');
 -- A queued Library summary for an evidence record, an in-flight run reading the duplicate, and a proposal naming a learn record.
 job:=(studio.studio_enqueue_job(loc,'studio.library_summary',jsonb_build_object('recordId',r1),'evstore-summary-'||r1,owner,1)).id;
 job:=(studio.studio_enqueue_job(loc,'studio.knowledge_agent',jsonb_build_object('subjectId',subject,'topicId',subject,'sourceRevisionId',r2),'evstore-run-'||r2,owner,1)).id;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 VALUES(loc,gen_random_uuid(),r2,1,encode(sha256(convert_to('Alpha beta gamma conversation text.','UTF8')),'hex'),job);
 learn:=md5('learn-project-evidence:'||loc||':'||topic||':Local project')::uuid;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(loc,learn,'reference','Local project','{"origin":"learn_project"}',owner) ON CONFLICT DO NOTHING;
 INSERT INTO studio.studio_knowledge_updates(location_id,id,subject_id,topic_id,action,proposed_statement,proposed_kind,evidence_refs,reasoning,authority,status,idempotency_key)
 VALUES(loc,upd,subject,topic,'add','A pending learn proposal.','claim',
   jsonb_build_array(jsonb_build_object('sourceId',learn,'authority','internal','citation',jsonb_build_object('quote','Pending learn quote.','pathLine','a.md:1'))),
   'seed','internal','proposed','evstore-update');
END $$;
