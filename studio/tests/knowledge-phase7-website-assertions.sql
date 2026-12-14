BEGIN;

CREATE FUNCTION pg_temp.website_fact(loc text,app text,actor text,subject uuid,topic uuid,st uuid,rev bigint,saved_paste uuid,fact text,quote text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v uuid; ev uuid:=gen_random_uuid(); body bytea:=convert_to(quote,'UTF8');
BEGIN
  PERFORM studio.studio_queue_knowledge_intake(loc,app,actor,subject,topic,saved_paste,body,quote);
  SELECT version_id INTO STRICT v FROM studio.studio_knowledge_paste_runs WHERE (location_id,submission_id)=(loc,saved_paste);
  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
    VALUES(loc,st,subject,topic,'approved','internal','{}',1) ON CONFLICT (location_id,id) DO NOTHING;
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,reason,original_status,level_state,levels)
    VALUES(loc,st,rev,fact,'Synthetic fixture','approved','current',
      studio.studio_validate_revision_reading_levels(fact,studio.studio_knowledge_edit_levels(fact),ARRAY[ev],true,ARRAY[ev]));
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority,relation)
    VALUES(loc,st,rev,ev,jsonb_build_object('submissionId',saved_paste,'sourceRevisionId',v,
      'partId',studio.studio_knowledge_paste_part_id(v,0),'ordinal',0,'quote',quote,'startByte',0,'endByte',octet_length(quote)),
      '{"origin":"paste","title":"PRIVATE_SOURCE_TITLE","positionStatus":"verified"}','internal','supports');
  PERFORM studio.studio_knowledge_record_quote_anchor(loc,st,rev,ev,encode(sha256(body),'hex'));
  UPDATE studio.studio_knowledge_statements SET head_revision=rev WHERE (location_id,id)=(loc,st);
  RETURN jsonb_build_object('statementId',st,'revision',rev,'evidenceId',ev);
END $$;

DO $$
DECLARE
  loc text:='website-phase7'; other text:='estio-website-phase7'; owner text:='website-phase7-owner';
  member text:='website-phase7-member'; admin2 text:='website-phase7-admin2'; estio_user text:='website-phase7-estio';
  subject uuid; sibling uuid; cross_subject uuid; restricted uuid; local_subject uuid;
  st uuid:=gen_random_uuid(); paste1 uuid:=gen_random_uuid(); paste2 uuid:=gen_random_uuid();
  public1 text:='The orchard opens on Friday. <script>literal text</script>';
  public2 text:='The orchard opens on Saturday.';
  quote1 text:='PRIVATE_QUOTE_MARKER Orchard hours. 💡';
  old_pin jsonb; revision2 jsonb; other_pin jsonb; private_pin jsonb; hidden_pin jsonb; local_pin jsonb;
  draft jsonb; unrelated jsonb; granted jsonb; state jsonb; snapshot jsonb; change_preview jsonb;
  preview_token uuid; stale_generation uuid; page_id text; role_id text; account_id text; impact jsonb; erased jsonb; req uuid;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Synthetic hosted Website',owner);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
    VALUES(loc,'substo',member,'member'),(loc,'substo',admin2,'admin');
  INSERT INTO public."Location"(id,name,domain) VALUES(other,'Synthetic tenant Website','orchard.estio.test');
  INSERT INTO public."User"(id,"clerkId",email) VALUES(estio_user,estio_user,'estio-website@example.test');
  INSERT INTO public."_LocationToUser"("A","B") VALUES(other,estio_user);
  INSERT INTO public."UserLocationRole"(id,"locationId","userId",role) VALUES('website-estio-admin',other,estio_user,'ADMIN');
  INSERT INTO public.public_site_domains(id,"updatedAt","locationId",hostname,role,status,"verificationToken")
    VALUES ('estio-canonical',now(),other,'orchard.estio.test','CANONICAL','ACTIVE','synthetic-estio'),
           ('estio-alias',now(),other,'www.orchard.estio.test','REDIRECT','ACTIVE','synthetic-alias');
  UPDATE public."Location" SET "websiteSlug"='orchard-hosted' WHERE id=loc;

  subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'PRIVATE_SUBJECT_NAME','product',ARRAY['feature'])->>'topicId')::uuid;
  sibling:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'PRIVATE_SIBLING','product',ARRAY['feature'])->>'topicId')::uuid;
  local_subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner,gen_random_uuid(),'LOCAL_SUBJECT','product',ARRAY['feature'])->>'topicId')::uuid;
  restricted:=(studio.studio_create_knowledge_topic(loc,'substo',owner,gen_random_uuid(),subject,subject,'PRIVATE_TOPIC')->>'topicId')::uuid;
  cross_subject:=(studio.studio_create_knowledge_subject(other,'estio',estio_user,gen_random_uuid(),'Estio Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
  old_pin:=pg_temp.website_fact(loc,'substo',owner,subject,subject,st,1,paste1,public1,quote1);
  private_pin:=pg_temp.website_fact(loc,'substo',owner,subject,subject,gen_random_uuid(),1,gen_random_uuid(),'PRIVATE_UNSELECTED orchard statement','PRIVATE_UNSELECTED_QUOTE');
  hidden_pin:=pg_temp.website_fact(loc,'substo',owner,subject,restricted,gen_random_uuid(),1,gen_random_uuid(),'PRIVATE_RESTRICTED orchard statement','PRIVATE_RESTRICTED_QUOTE');
  unrelated:=pg_temp.website_fact(loc,'substo',owner,sibling,sibling,gen_random_uuid(),1,gen_random_uuid(),'PRIVATE_SIBLING orchard statement','PRIVATE_SIBLING_QUOTE');
  local_pin:=pg_temp.website_fact(loc,'substo',owner,local_subject,local_subject,gen_random_uuid(),1,gen_random_uuid(),'LOCAL_SUBJECT orchard statement','LOCAL_SUBJECT_QUOTE');
  other_pin:=pg_temp.website_fact(other,'estio',estio_user,cross_subject,cross_subject,gen_random_uuid(),1,gen_random_uuid(),
    'Estio orchard opens at noon.', 'ESTIO_PRIVATE_QUOTE');
  UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,restricted);
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',owner,local_subject,local_subject,gen_random_uuid(),
    convert_to('LOCAL_ONLY_MARKER','UTF8'),'LOCAL_ONLY_MARKER',true);

  BEGIN
    PERFORM studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(old_pin));
    RAISE EXCEPTION 'Unpublished hosted site accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  UPDATE public."Location" SET "websitePublished"=true WHERE id=loc;

  BEGIN
    PERFORM studio.studio_read_knowledge_website(loc,'substo',member,subject,'');
    RAISE EXCEPTION 'Member read publication workspace';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_read_knowledge_website(loc,'estio',owner,subject,'');
    RAISE EXCEPTION 'Wrong app accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT studio.studio_read_knowledge_website(other,'estio',estio_user,subject,'') IS NULL;
  ASSERT studio.studio_read_knowledge_website(loc,'substo',owner,subject,'orchard')->'options'
    @> jsonb_build_array(old_pin,private_pin);
  ASSERT jsonb_array_length(studio.studio_read_knowledge_website(loc,'substo',owner,subject,'orchard')->'options')=2;
  ASSERT NOT (studio.studio_read_knowledge_website(loc,'substo',owner,subject,'')::text LIKE '%PRIVATE_QUOTE_MARKER%');
  FOR granted IN SELECT value FROM jsonb_array_elements(jsonb_build_array(hidden_pin,unrelated,other_pin,local_pin)) LOOP
    BEGIN
      PERFORM studio.studio_preview_knowledge_website(loc,'substo',owner,
        CASE WHEN granted=local_pin THEN local_subject ELSE subject END,'orchard','Orchard hours',jsonb_build_array(granted));
      RAISE EXCEPTION 'Ineligible statement reached preview';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
  END LOOP;

  INSERT INTO public."ContentPage"(id,"locationId","updatedAt",slug,title) VALUES('ordinary-draft',loc,now(),'orchard','Ordinary draft');
  BEGIN
    PERFORM studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(old_pin));
    RAISE EXCEPTION 'Draft collision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  UPDATE public."ContentPage" SET slug='draft-next' WHERE id='ordinary-draft';

  draft:=studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(old_pin));
  preview_token:=(draft->>'token')::uuid;
  ASSERT draft#>>'{items,0,text}'=public1 AND draft#>>'{items,0,quote}'=quote1;
  ASSERT draft#>>'{items,0,source}' IS NOT NULL AND jsonb_array_length(draft->'items')=1;
  ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted','orchard')='[]';
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',admin2,subject,preview_token);
    RAISE EXCEPTION 'Another admin reused the token';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  SELECT id INTO role_id FROM studio.studio_location_members WHERE (location_id,clerk_user_id)=(loc,owner);
  SELECT "userId" INTO account_id FROM public."UserLocationRole" WHERE id=role_id;
  DELETE FROM public."_LocationToUser" WHERE ("A","B")=(loc,account_id);
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,preview_token);
    RAISE EXCEPTION 'Disconnected account reused token';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO public."_LocationToUser"("A","B") VALUES(loc,account_id);
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,preview_token);
    RAISE EXCEPTION 'Reconnected account reused token';
  EXCEPTION WHEN serialization_failure THEN NULL; END;

  draft:=studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(old_pin));
  preview_token:=(draft->>'token')::uuid;
  UPDATE public."Location" SET "websiteSlug"='orchard-hosted-next' WHERE id=loc;
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,preview_token);
    RAISE EXCEPTION 'Stale site address approved';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  UPDATE public."Location" SET "websiteSlug"='orchard-hosted' WHERE id=loc;
  draft:=studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(old_pin));
  preview_token:=(draft->>'token')::uuid;
  UPDATE public."ContentPage" SET slug='orchard' WHERE id='ordinary-draft';
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,preview_token);
    RAISE EXCEPTION 'Racing ordinary editor was overwritten';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  ASSERT (SELECT NOT published AND title='Ordinary draft' FROM public."ContentPage" WHERE id='ordinary-draft');
  UPDATE public."ContentPage" SET slug='draft-next' WHERE id='ordinary-draft';
  PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,preview_token);

  snapshot:=studio.studio_public_knowledge_website(loc,'substo','orchard-hosted','orchard');
  ASSERT (snapshot->0)-ARRAY['title','paragraphs','updatedAt','slug']='{}';
  ASSERT snapshot#>>'{0,paragraphs,0}'=public1;
  ASSERT jsonb_array_length(snapshot#>'{0,paragraphs}')=1 AND snapshot::text NOT LIKE '%PRIVATE_%';
  ASSERT snapshot::text NOT LIKE '%'||st||'%' AND snapshot::text NOT LIKE '%'||(old_pin->>'evidenceId')||'%';
  SELECT p.page_id INTO page_id FROM studio.studio_knowledge_website_pages p WHERE (p.location_id,p.subject_id)=(loc,subject);
  ASSERT (SELECT NOT published AND content IS NULL AND blocks IS NULL FROM public."ContentPage" WHERE id=page_id);
  BEGIN
    UPDATE public."ContentPage" SET published=true WHERE id=page_id;
    RAISE EXCEPTION 'Ordinary editor published the reservation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SET CONSTRAINTS ALL IMMEDIATE;
  BEGIN
    DELETE FROM public."ContentPage" WHERE id=page_id;
    RAISE EXCEPTION 'Ordinary editor deleted the reservation';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  SET CONSTRAINTS ALL DEFERRED;
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,preview_token);
    RAISE EXCEPTION 'Consumed approval was replayed';
  EXCEPTION WHEN serialization_failure THEN NULL; END;

  -- Same page slug on the active domain in another Location.
  draft:=studio.studio_preview_knowledge_website(other,'estio',estio_user,cross_subject,'orchard','Estio hours',jsonb_build_array(other_pin));
  PERFORM studio.studio_approve_knowledge_website(other,'estio',estio_user,cross_subject,(draft->>'token')::uuid);
  ASSERT studio.studio_public_knowledge_website(other,'estio','orchard.estio.test','orchard')#>>'{0,paragraphs,0}'='Estio orchard opens at noon.';
  ASSERT studio.studio_public_knowledge_website(other,'estio','www.orchard.estio.test','orchard')='[]';
  ASSERT studio.studio_public_knowledge_website(loc,'estio','orchard.estio.test','orchard')='[]';
  ASSERT studio.studio_public_knowledge_website(other,'substo','orchard-hosted','orchard')='[]';
  UPDATE public.public_site_domains SET status='VERIFIED' WHERE id='estio-canonical';
  ASSERT studio.studio_public_knowledge_website(other,'estio','orchard.estio.test','orchard')='[]';
  UPDATE public.public_site_domains SET status='ACTIVE' WHERE id='estio-canonical';
  UPDATE public."Location" SET "websitePublished"=false WHERE id=loc;
  ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted',NULL)='[]';
  UPDATE public."Location" SET "websitePublished"=true WHERE id=loc;

  state:=studio.studio_read_knowledge_website(loc,'substo',owner,subject,'');
  stale_generation:=(state->>'generation')::uuid;
  ASSERT state#>>'{current,outOfDate}'='false',state::text;
  draft:=studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Old review',jsonb_build_array(old_pin));
  preview_token:=(draft->>'token')::uuid;
  revision2:=pg_temp.website_fact(loc,'substo',owner,subject,subject,st,2,paste2,public2,'PRIVATE_REVISED_QUOTE');
  ASSERT studio.studio_read_knowledge_website(loc,'substo',owner,subject,'')#>>'{current,outOfDate}'='true';
  ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted','orchard')=snapshot;
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,preview_token);
    RAISE EXCEPTION 'Stale private revision approved';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  change_preview:=studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(revision2));
  ASSERT change_preview#>>'{current,paragraphs,0}'=public1 AND change_preview#>>'{items,0,text}'=public2;
  PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,(change_preview->>'token')::uuid);
  ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted','orchard')#>>'{0,paragraphs,0}'=public2;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_website_versions WHERE location_id=loc)=2;
  BEGIN
    PERFORM studio.studio_withdraw_knowledge_website(loc,'substo',owner,subject,stale_generation);
    RAISE EXCEPTION 'Stale withdrawal was allowed';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  state:=studio.studio_read_knowledge_website(loc,'substo',owner,subject,'');
  draft:=studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(revision2));
  PERFORM studio.studio_withdraw_knowledge_website(loc,'substo',owner,subject,(state->>'generation')::uuid);
  ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted',NULL)='[]';
  ASSERT EXISTS (SELECT FROM public."ContentPage" WHERE id=page_id);
  BEGIN
    PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,(draft->>'token')::uuid);
    RAISE EXCEPTION 'Preview created before withdrawal was replayed';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  draft:=studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(revision2));
  PERFORM studio.studio_approve_knowledge_website(loc,'substo',owner,subject,(draft->>'token')::uuid);

  -- Rehearse replay against the current pre-erasure image, then issue the live command.
  BEGIN
    req:=gen_random_uuid();
    PERFORM studio.studio_replay_knowledge_erasure(loc,req,'paste',paste2,'substo',owner,now());
    ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted',NULL)='[]';
    ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_website_versions WHERE location_id=loc AND paragraphs @> ARRAY[public2]);
    RAISE EXCEPTION USING ERRCODE='Z7001',MESSAGE='Roll back synthetic restore rehearsal';
  EXCEPTION WHEN SQLSTATE 'Z7001' THEN NULL; END;
  ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted','orchard')#>>'{0,paragraphs,0}'=public2;
  impact:=studio.studio_preview_knowledge_erasure(loc,'substo',owner,'paste',paste2);
  erased:=studio.studio_request_knowledge_erasure(loc,'substo',owner,gen_random_uuid(),'paste',paste2,1,impact->>'stamp');
  ASSERT erased->>'outcome'='accepted',erased::text;
  ASSERT studio.studio_public_knowledge_website(loc,'substo','orchard-hosted',NULL)='[]';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_website_versions WHERE location_id=loc)=1;
  ASSERT studio.studio_public_knowledge_website(other,'estio','orchard.estio.test',NULL)#>>'{0,title}'='Estio hours';
  BEGIN
    PERFORM studio.studio_preview_knowledge_website(loc,'substo',owner,subject,'orchard','Orchard hours',jsonb_build_array(revision2));
    RAISE EXCEPTION 'Erased material returned to preview';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  ASSERT NOT has_function_privilege('anon','studio.studio_preview_knowledge_website(text,text,text,uuid,text,text,jsonb)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','studio.studio_approve_knowledge_website(text,text,text,uuid,uuid)','EXECUTE');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_website_pins','SELECT');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_website_versions','UPDATE');
  RAISE NOTICE 'Website publication, both editions, authority, editor races, updates, withdrawal and erasure passed.';
END $$;
ROLLBACK;
