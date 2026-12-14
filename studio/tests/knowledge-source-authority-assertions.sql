BEGIN;
DO $$
DECLARE loc text:='kb-source-authority'; actor text:='source-authorizer'; admin text:='source-admin';
  subject uuid; watch uuid; request uuid:=gen_random_uuid(); job uuid; before_token text; result jsonb;
  draft jsonb:='{"sourceType":"web_page","authority":"official","cadenceHours":24,"target":{"url":"https://example.test/exports"}}';
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Automatic source fixture',admin);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',actor,'admin');
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',admin,gen_random_uuid(),'Automatic source fixture','product',ARRAY['feature'])->>'topicId')::uuid;
  draft:=draft||jsonb_build_object('subjectId',subject);
  watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',draft)->>'id')::uuid;
  draft:=draft||jsonb_build_object('id',watch);
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,request,'update',draft);
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',draft);
  SELECT target#>>'{_watch,token}' INTO before_token FROM studio.studio_knowledge_watches WHERE id=watch;
  SELECT id INTO STRICT job FROM studio.studio_jobs WHERE location_id=loc AND idempotency_key='knowledge-watch:'||before_token;
  UPDATE studio.studio_jobs SET status='running',lease_owner='old-watch',lease_token=gen_random_uuid(),
    lease_expires_at=clock_timestamp()+interval '60 seconds' WHERE id=job;

  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=actor;
  ASSERT (SELECT authorization_revoked AND NOT enabled AND target#>>'{_watch,token}' IS NULL
    FROM studio.studio_knowledge_watches WHERE id=watch);
  ASSERT (SELECT status='cancelled' AND lease_token IS NULL FROM studio.studio_jobs WHERE id=job);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',actor,'admin');
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,request,'update',draft);
  ASSERT (SELECT authorization_revoked FROM studio.studio_knowledge_watches WHERE id=watch), 'An old save restored automatic authority';
  BEGIN
    PERFORM studio.studio_knowledge_watch_command(loc,'substo',admin,gen_random_uuid(),'enable',draft||'{"enabled":true}');
    RAISE EXCEPTION 'A different admin silently resumed the old authorization';
  EXCEPTION WHEN SQLSTATE 'KW009' THEN NULL; END;
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',admin,gen_random_uuid(),'update',draft);
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',admin,gen_random_uuid(),'enable',draft||'{"enabled":true}');
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',admin,gen_random_uuid(),'run',draft);
  ASSERT (SELECT enabled AND NOT authorization_revoked AND target#>>'{_watch,actor}'=admin
    AND target#>>'{_watch,token}'<>before_token FROM studio.studio_knowledge_watches WHERE id=watch);
END $$;
ROLLBACK;
