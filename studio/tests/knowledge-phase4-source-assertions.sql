BEGIN;
\ir knowledge-phase4-source-fixture.sql
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT current_setting('fixture.phase4_legacy',true) IS DISTINCT FROM 'yes' $$;

DO $$
DECLARE loc text:='phase4-source-fixture'; actor text:='source-owner'; token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex');
  setup jsonb; subject uuid; topic uuid; rec uuid:=gen_random_uuid(); video uuid:=gen_random_uuid();
  first_capture uuid:=gen_random_uuid(); late_capture uuid:=gen_random_uuid(); next_capture uuid:=gen_random_uuid();
  job uuid; retry uuid; body_job uuid; slide_job uuid; late_slide_job uuid;
  claim jsonb; command jsonb; proof jsonb; statement record; old_unit uuid; result jsonb; decision uuid; binding uuid;
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,'KBCURS4R',token);
  subject:=(setup->>'subject')::uuid; topic:=(setup->>'topic')::uuid;
  PERFORM studio.studio_save_record(loc,rec,'reference','Stored instructions',
    '{"description":"Seed sacks are weighed at intake."}',0,actor);
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,rec,NULL,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec);
  ASSERT (SELECT source_outcome IS NULL FROM studio.studio_knowledge_agent_intakes WHERE job_id=job);
  claim:=pg_temp.phase4_claim(token,job);
  command:=pg_temp.phase4_stage(token,claim,topic);
  SELECT (final_request#>>'{processedPartIds,0}')::uuid INTO STRICT old_unit FROM studio.studio_knowledge_agent_intakes WHERE job_id=job;
  PERFORM studio.studio_priority_device_command(token,'substo','fail',claim||
    '{"failure":{"code":"fixture_disconnect","message":"Synthetic connection loss.","retryable":false}}');
  ASSERT NOT pg_temp.phase4_complete(token,command);
  ASSERT (SELECT source_outcome IS NULL FROM studio.studio_knowledge_agent_intakes WHERE job_id=job);

  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,rec,NULL,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT retry FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec);
  ASSERT retry<>job;
  claim:=pg_temp.phase4_claim(token,retry);
  command:=pg_temp.phase4_stage(token,claim,topic);
  ASSERT (SELECT final_request#>>'{processedPartIds,0}'=old_unit::text FROM studio.studio_knowledge_agent_intakes WHERE job_id=retry);
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT pg_temp.phase4_complete(token,command),'The runner must acknowledge a lost completion reply';
  ASSERT (SELECT source_outcome->>'outcome'='skipped' AND source_outcome->'skipReasons' ? old_unit::text
    FROM studio.studio_knowledge_agent_intakes WHERE job_id=retry);
  result:=studio.studio_import_taught(loc,rec);
  ASSERT result @> '{"added":0,"review":0,"dismissed":0}' AND jsonb_array_length(result->'skips')=1,result::text;
  ASSERT (SELECT count(*)=1 FROM studio.studio_import_result_runs(loc,'substo',actor,rec));
  ASSERT (SELECT count(DISTINCT continuation_key)=1 AND count(*)=2 FROM studio.studio_knowledge_run_usage WHERE job_id IN (job,retry));

  PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,rec,NULL,subject);
  ASSERT (SELECT body_job_id=retry FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec));
  UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,goal}',to_jsonb('Learn intake weights.'::text)) WHERE (location_id,id)=(loc,subject);
  PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,rec,NULL,subject);
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec);
  ASSERT job IS DISTINCT FROM retry;
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,job),topic,'Seed sacks are weighed at intake.','Seed sacks are weighed at intake.');
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_changes WHERE location_id=loc AND receipt->>'sourceIntakeJobId'=job::text);

  PERFORM studio.studio_save_record(loc,video,'reference','Demonstration',
    '{"url":"https://www.youtube.com/watch?v=ZZZZZZZZZ41","platform":"youtube","format":"video"}',0,actor);
  PERFORM pg_temp.phase4_video(loc,actor,video,first_capture,12.25,15.75,'Dry seeds rest before packing.','Label each bin with its date.');
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,first_capture,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT body_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  ASSERT (SELECT slides_job_id IS NULL FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video)),
    'Ready OCR cannot acknowledge the unfinished transcript';
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,body_job),topic,
    'Dry seeds rest before packing.','Dry seeds rest before packing.');
  ASSERT pg_temp.phase4_complete(token,command);
  SELECT slides_job_id INTO STRICT slide_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  ASSERT slide_job IS NOT NULL AND slide_job<>body_job;
  ASSERT (SELECT source_outcome IS NULL FROM studio.studio_knowledge_agent_intakes WHERE job_id=slide_job);
  ASSERT studio.studio_import_taught(loc,video) @> '{"added":1,"review":0}';
  SELECT id INTO STRICT binding FROM studio.studio_knowledge_subject_sources WHERE (location_id,library_record_id)=(loc,video);
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,binding,'ask');
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,slide_job),topic,
    'Label each bin with its date.','Each storage bin has a date label.');
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT pg_temp.phase4_complete(token,command);

  result:=studio.studio_import_taught(loc,video);
  ASSERT result @> '{"added":1,"review":1,"auto":1}',result::text;
  ASSERT (SELECT count(*)=2 FROM studio.studio_import_result_runs(loc,'substo',actor,video) WHERE status='succeeded');
  ASSERT (SELECT count(*)=1 FROM studio.studio_import_result_changes(loc,video,subject,ARRAY[body_job,slide_job]) WHERE state='pending' AND job_id=slide_job);
  SELECT id INTO STRICT decision FROM studio.studio_import_result_changes(loc,video,subject,ARRAY[slide_job]) WHERE state='pending';
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),decision,'owner')->>'outcome'='applied';
  ASSERT studio.studio_import_taught(loc,video) @> '{"added":2,"review":0,"auto":1}';
  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),decision)->>'outcome'='undone';
  ASSERT studio.studio_import_taught(loc,video) @> '{"added":1,"review":0,"undone":1}';
  ASSERT (SELECT count(*)=1 FROM studio.studio_import_result_changes(loc,video,subject,ARRAY[body_job,slide_job]) WHERE state='applied');
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=decision::text AND undone_by_change_id IS NOT NULL);
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,binding,'auto');

  -- A delayed slide pass preserves the unchanged body position. A visual
  -- status change can admit OCR without another transcript run.
  PERFORM pg_temp.phase4_video(loc,actor,video,late_capture,12.25,15.75,
    'Dry seeds rest before packing.','Use waterproof labels.',false);
  PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,video,late_capture,subject);
  ASSERT (SELECT body_job_id=body_job AND slides_job_id IS NULL FROM studio.studio_knowledge_imports
    WHERE (location_id,record_id)=(loc,video));
  UPDATE studio.studio_video_transcriptions SET visual_status='ready' WHERE (location_id,id)=(loc,late_capture);
  SELECT slides_job_id INTO STRICT late_slide_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  ASSERT late_slide_job IS NOT NULL AND late_slide_job<>slide_job;
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,late_slide_job),topic);
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'substo',actor,video) WHERE job_id=slide_job);
  ASSERT studio.studio_import_taught(loc,video) @> '{"added":1,"review":0,"undone":0}';

  PERFORM pg_temp.phase4_video(loc,actor,video,next_capture,28.125,30.5,'Seed bags have a batch code.','Check each label before shipping.');
  PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,video,next_capture,subject);
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  ASSERT job<>body_job;
  ASSERT (SELECT slides_job_id IS NULL FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video));
  FOR statement IN SELECT e.statement_id,e.revision_no,e.evidence_id,e.payload FROM studio.studio_knowledge_statement_evidence e
    WHERE e.location_id=loc AND e.source_id=video AND e.revision_no=1 LOOP
    proof:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,statement.statement_id,statement.revision_no,statement.evidence_id);
    ASSERT proof->>'status'='ok' AND proof->>'positionStatus'='verified_native',proof::text;
    ASSERT proof#>>'{position,transcriptionId}'=first_capture::text AND proof#>>'{position,start_sec}'='12.25';
    ASSERT proof->>'fingerprint'=proof#>>'{position,sourceVersion}';
    IF statement.payload->>'type'='speech' THEN
      ASSERT proof->>'quote'='Dry seeds rest before packing.' AND proof#>>'{position,end_sec}'='15.75';
    ELSE
      ASSERT proof->>'quote'='Label each bin with its date.' AND proof#>>'{position,slide}'='1' AND proof#>>'{position,frameIndex}'='0';
    END IF;
  END LOOP;
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND source_id=video AND revision_no=1);

  claim:=pg_temp.phase4_claim(token,job);
  command:=pg_temp.phase4_stage(token,claim,topic);
  -- Change only the source revision while the learning lease is still valid.
  UPDATE studio.studio_records SET payload=(payload-'transcriptionId')||'{"transcript":"A replacement capture."}',version=version+1
    WHERE (location_id,id)=(loc,video);
  BEGIN
    ASSERT NOT pg_temp.phase4_complete(token,command),'Stale source completed';
  EXCEPTION WHEN SQLSTATE 'KA005' OR SQLSTATE 'KA008' THEN NULL; END;
  ASSERT (SELECT source_outcome IS NULL FROM studio.studio_knowledge_agent_intakes WHERE job_id=job);
  PERFORM studio.studio_priority_device_command(token,'substo','fail',claim||
    '{"failure":{"code":"fixture_stale","message":"Synthetic stale source.","retryable":false}}');
  UPDATE studio.studio_records SET deleted_at=clock_timestamp(),bin_group=id WHERE (location_id,id)=(loc,video);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'substo',actor,video));
  BEGIN
    PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,video,NULL,subject);
    RAISE EXCEPTION 'Binned Library evidence was queued';
  EXCEPTION WHEN no_data_found THEN NULL; END;
END $$;

DO $$
DECLARE loc text:='phase4-watch-fixture'; actor text:='watch-owner'; device_token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex');
  setup jsonb; subject uuid; topic uuid; watch uuid; discovery uuid; worker_lease uuid:=gen_random_uuid();
  watch_token uuid; draft jsonb; article uuid; second_article uuid; first_job uuid; retry uuid; next_job uuid;
  claim jsonb; command jsonb; body text:='A crate holds twelve seed packets.'; fingerprint text; pos jsonb;
  changed_body text:='Crates use recycled fibre.'; changed_article uuid; changed_job uuid; pending uuid; binding uuid;
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,'KBW4TCHR',device_token);
  subject:=(setup->>'subject')::uuid; topic:=(setup->>'topic')::uuid;
  draft:=jsonb_build_object('subjectId',subject,'sourceType','web_page','authority','official','cadenceHours',24,
    'target','{"url":"https://example.test/seed-notes"}'::jsonb);
  watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',draft)->>'id')::uuid;
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',draft||jsonb_build_object('id',watch));
  SELECT (target#>>'{_watch,token}')::uuid INTO STRICT watch_token FROM studio.studio_knowledge_watches WHERE id=watch;
  UPDATE studio.studio_jobs SET status='running',lease_owner='phase4-web',lease_token=worker_lease,
    lease_expires_at=clock_timestamp()+interval '60 seconds'
    WHERE location_id=loc AND idempotency_key='knowledge-watch:'||watch_token RETURNING id INTO STRICT discovery;
  fingerprint:=encode(sha256(convert_to(body,'UTF8')),'hex');
  article:=(studio.studio_save_knowledge_watch_evidence(loc,watch,watch_token,worker_lease,'https://example.test/seed-notes',
    fingerprint,'Seed notes',jsonb_build_object('description',body,'url','https://example.test/seed-notes'),false)->>'id')::uuid;
  ASSERT studio.studio_pending_knowledge_watch_intake(loc,watch,watch_token,worker_lease)=jsonb_build_array(article),
    'A captured version must be recoverable before enqueue';
  first_job:=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,worker_lease,article);
  ASSERT first_job IS NOT NULL AND first_job=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,worker_lease,article);
  ASSERT studio.studio_checkpoint_knowledge_watch(loc,watch,watch_token,worker_lease,'https://example.test/seed-notes',fingerprint);
  ASSERT (SELECT cursor->>'lastReadAt' IS NULL FROM studio.studio_knowledge_subject_sources WHERE (location_id,watch_id)=(loc,watch));
  ASSERT (SELECT source_outcome IS NULL FROM studio.studio_knowledge_agent_intakes WHERE job_id=first_job);
  claim:=pg_temp.phase4_claim(device_token,first_job);
  command:=pg_temp.phase4_stage(device_token,claim,topic,body,'A crate holds twelve seed packets.');
  PERFORM studio.studio_priority_device_command(device_token,'substo','fail',claim||
    '{"failure":{"code":"fixture_disconnect","message":"Synthetic connection loss.","retryable":false}}');
  ASSERT NOT pg_temp.phase4_complete(device_token,command);
  -- The later check can replay without fetching a feed entry that is gone.
  ASSERT studio.studio_pending_knowledge_watch_intake(loc,watch,watch_token,worker_lease)=jsonb_build_array(article);
  retry:=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,worker_lease,article);
  ASSERT retry<>first_job;
  command:=pg_temp.phase4_stage(device_token,pg_temp.phase4_claim(device_token,retry),topic,body,'A crate holds twelve seed packets.');
  ASSERT pg_temp.phase4_complete(device_token,command);
  ASSERT pg_temp.phase4_complete(device_token,command);
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_changes WHERE location_id=loc AND receipt->>'sourceIntakeJobId'=retry::text);
  ASSERT studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,worker_lease,article)=retry;
  ASSERT studio.studio_pending_knowledge_watch_intake(loc,watch,watch_token,worker_lease)='[]'::jsonb;
  ASSERT studio.studio_checkpoint_knowledge_watch(loc,watch,watch_token,worker_lease,'https://example.test/seed-notes',fingerprint);
  ASSERT (SELECT cursor->>'lastReadAt' IS NOT NULL FROM studio.studio_knowledge_subject_sources WHERE (location_id,watch_id)=(loc,watch)),
    'Discovery sync must retain the saved learning position';

  SELECT id INTO STRICT binding FROM studio.studio_knowledge_subject_sources WHERE (location_id,watch_id)=(loc,watch);
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,binding,'ask');
  changed_article:=(studio.studio_save_knowledge_watch_evidence(loc,watch,watch_token,worker_lease,'https://example.test/seed-notes',
    encode(sha256(convert_to(changed_body,'UTF8')),'hex'),'Seed notes',
    jsonb_build_object('description',changed_body,'url','https://example.test/seed-notes'),false)->>'id')::uuid;
  ASSERT changed_article<>article;
  changed_job:=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,worker_lease,changed_article);
  command:=pg_temp.phase4_stage(device_token,pg_temp.phase4_claim(device_token,changed_job),topic,changed_body,'Crates use recycled fibre.');
  ASSERT pg_temp.phase4_complete(device_token,command);
  SELECT idempotency_key::uuid INTO STRICT pending FROM studio.studio_knowledge_changes
    WHERE location_id=loc AND receipt->>'sourceIntakeJobId'=changed_job::text AND status='pending';
  ASSERT studio.studio_read_knowledge_pending_quotes(loc,'substo',actor,subject,pending)=jsonb_build_array(changed_body);
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_source_cursor
    WHERE (location_id,binding_id,item_key)=(loc,binding,'https://example.test/seed-notes'));

  second_article:=(studio.studio_save_knowledge_watch_evidence(loc,watch,watch_token,worker_lease,'https://example.test/seed-notes-2',
    fingerprint,'Second seed note',jsonb_build_object('description',body,'url','https://example.test/seed-notes-2'),false)->>'id')::uuid;
  ASSERT second_article<>article,'Equal content at two keys must keep separate provenance';
  next_job:=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,worker_lease,second_article);
  command:=pg_temp.phase4_stage(device_token,pg_temp.phase4_claim(device_token,next_job),topic);
  pos:=studio.studio_knowledge_watch_impact(loc,'substo',actor,subject,watch);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,subject,watch,gen_random_uuid(),'bin',
    pos->>'stamp')->>'outcome'='ok';
  ASSERT NOT pg_temp.phase4_complete(device_token,command);
  ASSERT (SELECT source_outcome IS NULL FROM studio.studio_knowledge_agent_intakes WHERE job_id=next_job);
  ASSERT studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,worker_lease,second_article) IS NULL;
  ASSERT studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),pending,'owner')->>'outcome'='stale';
  BEGIN
    PERFORM studio.studio_read_knowledge_pending_quotes('phase4-source-fixture','substo',actor,subject,pending);
    RAISE EXCEPTION 'A foreign Location could open the watch receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

END $$;
DO $$
DECLARE loc text:='phase4-revocation'; administrator text:='fixture-admin'; actor text:='watch-authorizer';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); subject uuid; topic uuid;
  watch uuid; job uuid; watch_token uuid; lease uuid:=gen_random_uuid(); captured uuid; draft jsonb; command jsonb;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Watch revocation fixture',administrator);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',actor,'admin');
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',administrator,gen_random_uuid(),
    'Seed library','product',ARRAY['feature'])->>'topicId')::uuid;
  topic:=(studio.studio_create_knowledge_topic(loc,'substo',administrator,gen_random_uuid(),subject,subject,'Storage')->>'topicId')::uuid;
  PERFORM pg_temp.phase4_pair(loc,actor,'KB4RVCKR',token);
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc) ON CONFLICT DO NOTHING;
  draft:=jsonb_build_object('subjectId',subject,'sourceType','web_page','authority','official','cadenceHours',24,
    'target','{"url":"https://example.test/stock"}'::jsonb);
  watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',draft)->>'id')::uuid;
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',draft||jsonb_build_object('id',watch));
  SELECT (target#>>'{_watch,token}')::uuid INTO STRICT watch_token FROM studio.studio_knowledge_watches WHERE id=watch;
  UPDATE studio.studio_jobs SET status='running',lease_owner='phase4-web',lease_token=lease,
    lease_expires_at=clock_timestamp()+interval '60 seconds'
    WHERE location_id=loc AND idempotency_key='knowledge-watch:'||watch_token;
  captured:=(studio.studio_save_knowledge_watch_evidence(loc,watch,watch_token,lease,'https://example.test/stock',
    repeat('a',64),'Seed notes','{"description":"Fixtures use dry storage."}',false)->>'id')::uuid;
  job:=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,lease,captured);
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,job),topic);
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=actor;
  ASSERT (SELECT NOT enabled AND authorization_revoked FROM studio.studio_knowledge_watches WHERE id=watch);
  BEGIN
    ASSERT NOT pg_temp.phase4_complete(token,command),'A revoked actor advanced the cursor';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_source_cursor WHERE location_id=loc);
END $$;
DO $$
DECLARE loc text:='phase4-transcript-destination'; actor text:='transcript-fixture-owner';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); setup jsonb;
  rec uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid(); second_capture uuid:=gen_random_uuid();
  subject uuid; topic uuid; job uuid; command jsonb; previous text:='Earlier passage in the same second.';
  quote text:='This is the cited passage.'; original text; proof jsonb; citation record; fingerprint text; current text;
  pending uuid;
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,'EXCTSPCH',token);
  subject:=(setup->>'subject')::uuid; topic:=(setup->>'topic')::uuid;
  PERFORM studio.studio_save_record(loc,rec,'reference','Exact transcript',
    '{"url":"https://www.youtube.com/watch?v=ZZZZZZZZZ42","platform":"youtube","format":"video"}',0,actor);
  PERFORM pg_temp.phase4_video(loc,actor,rec,capture,12.125,12.2,previous,'');
  original:='[00:00:12] '||previous||E'\n[00:00:12] '||quote;
  UPDATE studio.studio_video_transcript_chunks SET segments=segments||jsonb_build_array(
    jsonb_build_object('start',12.25,'end',12.9,'text',quote)) WHERE (location_id,transcription_id)=(loc,capture);
  UPDATE studio.studio_records SET payload=jsonb_set(payload,'{transcript}',to_jsonb(original))
    WHERE (location_id,id)=(loc,rec);
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,rec,capture,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec);
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,job),topic,quote,quote);
  ASSERT pg_temp.phase4_complete(token,command);
  SELECT statement_id,revision_no,evidence_id INTO STRICT citation
    FROM studio.studio_knowledge_statement_evidence WHERE (location_id,source_id)=(loc,rec);
  proof:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,citation.statement_id,citation.revision_no,citation.evidence_id);
  ASSERT proof->>'status'='ok' AND proof->>'positionStatus'='verified_native',proof::text;
  ASSERT proof#>>'{position,segment}'='2' AND proof#>>'{position,start_sec}'='12.25',proof::text;
  ASSERT substring(original FROM (proof#>>'{position,startChar}')::int+1 FOR char_length(quote))=quote;
  SELECT v.fingerprint INTO fingerprint FROM studio.studio_records r
    CROSS JOIN LATERAL studio.studio_knowledge_source_version(r,'body') v WHERE (r.location_id,r.id)=(loc,rec);
  ASSERT fingerprint=proof->>'fingerprint';

  PERFORM pg_temp.phase4_video(loc,actor,rec,second_capture,12.25,12.75,'A new passage at the old second.','');
  SELECT v.fingerprint INTO current FROM studio.studio_records r
    CROSS JOIN LATERAL studio.studio_knowledge_source_version(r,'body') v WHERE (r.location_id,r.id)=(loc,rec);
  ASSERT current<>fingerprint;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'substo',actor,rec) WHERE job_id=job);
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,citation.statement_id,citation.revision_no,citation.evidence_id)=proof;

  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,rec,second_capture,subject);
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec);
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,job),topic,'A new passage at the old second.','A revised recording has new text.');
  ASSERT pg_temp.phase4_complete(token,command);
  SELECT id INTO STRICT pending FROM studio.studio_import_result_changes(loc,rec,subject,ARRAY[job]) WHERE state='pending';
  ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),pending)->>'outcome'='dismissed';
  ASSERT studio.studio_import_taught(loc,rec) @> '{"added":0,"review":0,"dismissed":1}';
  PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,rec,second_capture,subject);
  ASSERT (SELECT body_job_id=job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec));
  ASSERT studio.studio_import_taught(loc,rec) @> '{"added":0,"review":0,"dismissed":1}';
END $$;

DO $$
DECLARE loc text:='phase4-legacy-import-result'; actor text:='legacy-import-owner'; rec uuid:=gen_random_uuid();
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); setup jsonb; subject uuid; topic uuid;
  job uuid; update_id uuid; command jsonb;
BEGIN
  PERFORM set_config('fixture.phase4_legacy','yes',true);
  setup:=pg_temp.phase4_source_fixture(loc,actor,'EXCTKG4C',token);
  subject:=(setup->>'subject')::uuid; topic:=(setup->>'topic')::uuid;
  PERFORM studio.studio_save_record(loc,rec,'reference','Legacy result',
    '{"description":"All crates have a label."}',0,actor);
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,rec,NULL,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,rec);
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,job),topic,
    'All crates have a label.','All crates have a label.');
  ASSERT pg_temp.phase4_complete(token,command);
  SELECT id INTO STRICT update_id FROM studio.studio_import_result_changes(loc,rec,subject,ARRAY[job]) WHERE NOT v2;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_updates WHERE (location_id,id,produced_by_job_id)=(loc,update_id,job));
  ASSERT studio.studio_import_taught(loc,rec) @> '{"added":0,"review":1}';
  UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,outlineAutoApply}','true')
    WHERE (location_id,id)=(loc,subject);
  PERFORM studio.studio_knowledge_update_command(loc,'substo',actor,gen_random_uuid(),update_id,'auto','{}');
  ASSERT studio.studio_import_taught(loc,rec) @> '{"added":1,"review":0}';
  PERFORM studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),update_id);
  ASSERT studio.studio_import_taught(loc,rec) @> '{"added":0,"review":0,"undone":1}';
  ASSERT (SELECT status='auto_applied' AND undone_at IS NOT NULL FROM studio.studio_knowledge_updates WHERE (location_id,id)=(loc,update_id));
END $$;

\if :{?phase4_server_results}
COMMIT;
\else
ROLLBACK;
\endif
