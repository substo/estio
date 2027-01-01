SET lock_timeout = '5s';
ALTER TABLE "BuildChatRelay" ADD COLUMN "deploymentQueue" JSONB;
RESET lock_timeout;
