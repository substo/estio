-- Separate from BuildTalk. No execution worker, planner or archiver consumes these turns.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE "BuildChatRelay" (
  "projectId" text PRIMARY KEY REFERENCES "BuildProject"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  policy text NOT NULL,
  models text[] NOT NULL,
  "seenAt" timestamptz(3) NOT NULL
);
CREATE TABLE "BuildChatTurn" (
  id uuid PRIMARY KEY,
  "projectId" text NOT NULL,
  "userId" text NOT NULL,
  "ownerVersion" uuid NOT NULL,
  "accountVersion" text NOT NULL,
  "threadId" uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 50),
  app text NOT NULL CHECK (app IN ('estio','substo')),
  model text NOT NULL,
  policy text NOT NULL,
  "productId" text,
  revision integer,
  question text NOT NULL,
  evidence text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','blocked','uncertain','answered')),
  claim uuid UNIQUE,
  "t3Thread" text,
  "t3Run" text,
  answer text,
  created timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  updated timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("projectId","userId") REFERENCES "BuildProjectMember"("projectId","userId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  UNIQUE ("threadId",ordinal),
  UNIQUE ("t3Thread","t3Run"),
  CHECK (("productId" IS NULL) = (revision IS NULL)),
  CHECK ((status = 'answered') = (answer IS NOT NULL)),
  CHECK (status <> 'answered' OR ("t3Thread" IS NOT NULL AND "t3Run" IS NOT NULL))
);
CREATE INDEX "BuildChatTurn_owner" ON "BuildChatTurn"("projectId","userId","ownerVersion",updated DESC);
CREATE INDEX "BuildChatTurn_queue" ON "BuildChatTurn"("projectId",status,created);
-- Two concurrent reservations cannot bind different conversations to one T3 thread.
CREATE UNIQUE INDEX "BuildChatTurn_destination" ON "BuildChatTurn"("t3Thread") WHERE ordinal = 1;
COMMIT;
