-- A collection is authorized by one watch token. The device claim requires
-- that same token on the watch. Once retired it cannot be claimed again.
CREATE FUNCTION studio.studio_retire_conversation_collector() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  retired text := OLD.target#>>'{_watch,token}';
BEGIN
  WITH closed AS (
    UPDATE studio.studio_jobs j
    SET status='cancelled', finished_at=statement_timestamp(), updated_at=statement_timestamp(),
        last_error_code='knowledge_watch_superseded',
        last_error_message='The source check ended before this Mac task started. The next check uses the saved position.'
    WHERE j.location_id=OLD.location_id AND j.kind='studio.knowledge_repository'
      AND j.idempotency_key='knowledge-watch-device:'||retired||':repo'
      AND j.execution_target='device' AND j.status='queued' AND j.attempts=0
      AND j.lease_owner IS NULL AND j.lease_token IS NULL AND j.lease_expires_at IS NULL
      AND j.finished_at IS NULL AND j.result IS NULL
      AND j.payload->>'watchId'=OLD.id::text AND j.payload->>'token'=retired
      AND j.payload @> '{"sourceType":"agent_conversations","conversationAgent":true,"localProjectCollection":true}'
    RETURNING j.id,j.location_id,j.attempts,j.last_error_code
  )
  INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,error_code)
  SELECT id,location_id,attempts,'cancelled',last_error_code FROM closed;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION studio.studio_retire_conversation_collector() FROM PUBLIC;
-- Standalone restores can omit the older client roles. Revoke explicit
-- grants where present, including grants inherited from default privileges.
DO $revoke$
DECLARE grantee text;
BEGIN
  FOR grantee IN SELECT rolname FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role', 'estio_app')
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON FUNCTION studio.studio_retire_conversation_collector() FROM %I', grantee);
  END LOOP;
END $revoke$;

CREATE TRIGGER studio_retire_conversation_collector
AFTER UPDATE OF target ON studio.studio_knowledge_watches
FOR EACH ROW WHEN (OLD.source_type='agent_conversations'
  AND OLD.target#>>'{_watch,token}' IS NOT NULL
  AND OLD.target#>>'{_watch,token}' IS DISTINCT FROM NEW.target#>>'{_watch,token}')
EXECUTE FUNCTION studio.studio_retire_conversation_collector();
