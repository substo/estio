BEGIN;
SET LOCAL lock_timeout = '5s';
-- Existing plan-only conversations have no task authority.
ALTER TABLE "BuildChatRelay" ADD COLUMN routes text[] NOT NULL DEFAULT '{}';
ALTER TABLE "BuildChatTurn" ADD COLUMN workflow jsonb,
  ADD CONSTRAINT "BuildChatTurn_task" CHECK (workflow IS NULL OR
    (jsonb_typeof(workflow)='object' AND workflow ? 'stage' AND
     workflow->>'stage' IN ('plan','implement','verify','push','ship')));
COMMIT;
