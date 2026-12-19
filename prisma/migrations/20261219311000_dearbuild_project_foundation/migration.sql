BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "BuildMemberRole" AS ENUM ('OWNER', 'REVIEWER');

CREATE TABLE "BuildProject" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuildProject_pkey" PRIMARY KEY ("id"),
    -- Global queries and bearer credentials still exist. Remove only after isolation.
    CONSTRAINT "BuildProject_pilot_only" CHECK ("id" = 'estio-pilot')
);

CREATE TABLE "BuildProjectMember" (
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "BuildMemberRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "BuildProjectMember_pkey" PRIMARY KEY ("projectId","userId")
);

CREATE TABLE "BuildRepository" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "identity" TEXT NOT NULL,

    CONSTRAINT "BuildRepository_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BuildRepository_identity_format" CHECK ("identity" ~ '^[a-z0-9.-]+/[a-z0-9_-]+/[a-z0-9_.-]+$')
);

CREATE TABLE "BuildEdition" (
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,

    CONSTRAINT "BuildEdition_pkey" PRIMARY KEY ("projectId","key")
);

CREATE TABLE "BuildOrigin" (
    "projectId" TEXT NOT NULL,
    "editionKey" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "origin" TEXT NOT NULL,

    CONSTRAINT "BuildOrigin_pkey" PRIMARY KEY ("projectId","origin"),
    CONSTRAINT "BuildOrigin_https_only" CHECK ("origin" ~ '^https://[a-z0-9-]+([.][a-z0-9-]+)+$')
);

CREATE INDEX "BuildProjectMember_userId_idx" ON "BuildProjectMember"("userId");
CREATE UNIQUE INDEX "BuildRepository_projectId_identity_key" ON "BuildRepository"("projectId", "identity");

-- Constant defaults backfill all existing rows and support pre-project clients.
-- No data UPDATE, grant inference, execution or changes to existing unique keys.
INSERT INTO "BuildProject" ("id", "name") VALUES ('estio-pilot', 'Estio and Substo');
INSERT INTO "BuildRepository" ("id", "projectId", "identity")
VALUES ('estio-repository', 'estio-pilot', 'github.com/substo/estio');
INSERT INTO "BuildEdition" ("projectId", "key")
VALUES ('estio-pilot', 'estio'), ('estio-pilot', 'substo');
INSERT INTO "BuildOrigin" ("projectId", "editionKey", "environment", "origin") VALUES
    ('estio-pilot', 'estio', 'production', 'https://estio.co'),
    ('estio-pilot', 'substo', 'production', 'https://substo.com');

ALTER TABLE "BuildControl" ADD COLUMN "projectId" TEXT NOT NULL DEFAULT 'estio-pilot';
ALTER TABLE "BuildNode" ADD COLUMN "projectId" TEXT NOT NULL DEFAULT 'estio-pilot';
ALTER TABLE "BuildEdge" ADD COLUMN "projectId" TEXT NOT NULL DEFAULT 'estio-pilot';
ALTER TABLE "BuildJob" ADD COLUMN "projectId" TEXT NOT NULL DEFAULT 'estio-pilot';
ALTER TABLE "BuildTalk" ADD COLUMN "projectId" TEXT NOT NULL DEFAULT 'estio-pilot';

CREATE UNIQUE INDEX "BuildControl_projectId_id_key" ON "BuildControl"("projectId", "id");
CREATE UNIQUE INDEX "BuildNode_projectId_id_key" ON "BuildNode"("projectId", "id");
CREATE INDEX "BuildEdge_projectId_toId_idx" ON "BuildEdge"("projectId", "toId");
CREATE UNIQUE INDEX "BuildEdge_projectId_fromId_toId_kind_key" ON "BuildEdge"("projectId", "fromId", "toId", "kind");
CREATE INDEX "BuildJob_projectId_state_createdAt_idx" ON "BuildJob"("projectId", "state", "createdAt");
CREATE UNIQUE INDEX "BuildJob_projectId_key_key" ON "BuildJob"("projectId", "key");
CREATE INDEX "BuildTalk_projectId_state_updatedAt_idx" ON "BuildTalk"("projectId", "state", "updatedAt");
CREATE INDEX "BuildTalk_projectId_threadId_idx" ON "BuildTalk"("projectId", "threadId");

ALTER TABLE "BuildProjectMember" ADD CONSTRAINT "BuildProjectMember_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildProjectMember" ADD CONSTRAINT "BuildProjectMember_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildRepository" ADD CONSTRAINT "BuildRepository_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildEdition" ADD CONSTRAINT "BuildEdition_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildOrigin" ADD CONSTRAINT "BuildOrigin_projectId_editionKey_fkey"
    FOREIGN KEY ("projectId", "editionKey") REFERENCES "BuildEdition"("projectId", "key") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildControl" ADD CONSTRAINT "BuildControl_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildNode" ADD CONSTRAINT "BuildNode_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildEdge" ADD CONSTRAINT "BuildEdge_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Restore can recreate the original ON UPDATE CASCADE triggers in a different order.
-- Check project and node together after those ID cascades, without cascading project moves.
ALTER TABLE "BuildEdge" ADD CONSTRAINT "BuildEdge_projectId_fromId_fkey"
    FOREIGN KEY ("projectId", "fromId") REFERENCES "BuildNode"("projectId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
    DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "BuildEdge" ADD CONSTRAINT "BuildEdge_projectId_toId_fkey"
    FOREIGN KEY ("projectId", "toId") REFERENCES "BuildNode"("projectId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
    DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "BuildJob" ADD CONSTRAINT "BuildJob_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "BuildTalk" ADD CONSTRAINT "BuildTalk_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
