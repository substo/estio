-- Keep Ask-only input separate. A non-null workflow denotes a coding task.
-- No rewrite of existing chats or new privileges.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "BuildChatTurn" ADD COLUMN "askInput" jsonb;
ALTER TABLE "BuildChatTurn" ADD CONSTRAINT "BuildChatTurn_ask_input" CHECK (
  "askInput" IS NULL OR (workflow IS NULL AND jsonb_typeof("askInput") = 'object'
    AND "askInput" @> '{"waiting":true}' AND octet_length("askInput"::text) <= 65536)
) NOT VALID;
COMMIT;
