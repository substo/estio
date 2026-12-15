-- Add only the CRM columns required by the real notification writer.
ALTER TABLE public."User" ADD COLUMN "timeZone" text;
ALTER TABLE public."Location" ADD COLUMN "timeZone" text;
ALTER TABLE public."UserNotification"
  ADD COLUMN "userId" text NOT NULL REFERENCES public."User"(id),
  ADD COLUMN "createdAt" timestamp(3) NOT NULL DEFAULT current_timestamp,
  ADD COLUMN "updatedAt" timestamp(3) NOT NULL,
  ADD COLUMN "deepLinkUrl" text,
  ADD COLUMN "taskId" text,
  ADD COLUMN "contactId" text,
  ADD COLUMN "conversationId" text,
  ADD COLUMN "taskReminderJobId" text,
  ADD COLUMN "readAt" timestamp(3),
  ADD COLUMN "clickedAt" timestamp(3);

CREATE TABLE public."UserTaskReminderPreference" (
  id text PRIMARY KEY,
  "userId" text UNIQUE NOT NULL REFERENCES public."User"(id),
  "createdAt" timestamp(3) NOT NULL DEFAULT current_timestamp,
  "updatedAt" timestamp(3) NOT NULL DEFAULT current_timestamp,
  enabled boolean NOT NULL DEFAULT true,
  "inAppEnabled" boolean NOT NULL DEFAULT true,
  "webPushEnabled" boolean NOT NULL DEFAULT true,
  "quietHoursEnabled" boolean NOT NULL DEFAULT true,
  "quietHoursStartHour" integer NOT NULL DEFAULT 21,
  "quietHoursEndHour" integer NOT NULL DEFAULT 8,
  "defaultOffsets" jsonb
);
CREATE TABLE public."UserNotificationDelivery" (
  id text PRIMARY KEY,
  "notificationId" text NOT NULL REFERENCES public."UserNotification"(id) ON DELETE CASCADE,
  "createdAt" timestamp(3) NOT NULL DEFAULT current_timestamp,
  "updatedAt" timestamp(3) NOT NULL,
  channel text NOT NULL,
  status text NOT NULL,
  "attemptCount" integer NOT NULL,
  "deliveredAt" timestamp(3),
  "lastAttemptAt" timestamp(3),
  "lastError" text,
  metadata jsonb,
  UNIQUE ("notificationId", channel)
);
