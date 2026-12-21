-- Operator rehearsal schema. Does not remove the production pilot-only check,
-- add a queue, touch grants on existing tables or grant access to a web role.
BEGIN;
SET LOCAL lock_timeout='3s';
\ir tables.sql
COMMIT;
