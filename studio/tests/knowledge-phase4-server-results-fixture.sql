-- Extend the disposable CRM stand-in for the fields Prisma reads and writes for the bell.
ALTER TABLE public."User" ADD COLUMN "timeZone" text;
ALTER TABLE public."Location" ADD COLUMN "timeZone" text;
ALTER TABLE public."UserNotification"
  ADD COLUMN "createdAt" timestamp NOT NULL DEFAULT now(),
  ADD COLUMN "updatedAt" timestamp NOT NULL DEFAULT now(),
  ADD COLUMN "userId" text,
  ADD COLUMN "deepLinkUrl" text,
  ADD COLUMN "taskId" text,
  ADD COLUMN "contactId" text,
  ADD COLUMN "conversationId" text,
  ADD COLUMN "taskReminderJobId" text,
  ADD COLUMN "readAt" timestamp,
  ADD COLUMN "clickedAt" timestamp;
CREATE TABLE public."UserNotificationDelivery" (
  id text PRIMARY KEY, "createdAt" timestamp DEFAULT now(), "updatedAt" timestamp,
  "notificationId" text REFERENCES public."UserNotification"(id),
  channel text, status text, "attemptCount" int, "lastAttemptAt" timestamp, "deliveredAt" timestamp,
  "lastError" text, metadata jsonb
);
CREATE TABLE public."UserTaskReminderPreference" (
  id text PRIMARY KEY, "createdAt" timestamp DEFAULT now(), "updatedAt" timestamp DEFAULT now(),
  "userId" text UNIQUE, enabled boolean, "inAppEnabled" boolean, "webPushEnabled" boolean DEFAULT true,
  "defaultOffsets" jsonb,
  "quietHoursEnabled" boolean, "quietHoursStartHour" int, "quietHoursEndHour" int
);
INSERT INTO public."UserTaskReminderPreference"
  (id,"userId",enabled,"inAppEnabled","quietHoursEnabled","quietHoursStartHour","quietHoursEndHour")
SELECT id,id,true,true,false,21,8 FROM public."User" WHERE "clerkId" IN ('source-owner','external-owner');

INSERT INTO public."User"(id,"authRealm","clerkId",email) VALUES
  ('phase4-result-member','substo','phase4-result-member','member@example.test');
INSERT INTO public."UserLocationRole"(id,"userId","locationId") VALUES
  ('phase4-direct-member','phase4-result-member','phase4-source-fixture'),
  ('phase4-channel-member','phase4-result-member','phase4-external-fixture');
INSERT INTO public."_LocationToUser"("A","B") VALUES
  ('phase4-source-fixture','phase4-result-member'),
  ('phase4-external-fixture','phase4-result-member');
