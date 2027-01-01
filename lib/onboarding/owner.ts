import "server-only";
import db from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { validTimeZone } from "@/lib/studio/format-time";
import type { Actor } from "./service";
import { suggestedAction, type FirstAction } from "./entry";
import { finish, onboardingStateSchema } from "./state";

export class OnboardingError extends Error {}

/** Membership grants profile access. Only the matching owner admission starts first use. */
export async function ownerAction(actor: Actor, client: Prisma.TransactionClient = db) {
  if (actor.role !== "ADMIN" || actor.impersonating || !actor.dbUserId) return null;
  const [request] = await client.$queryRaw<{ goal: string | null }[]>`
    select details->>'goal' as goal from access_request
    where realm = ${actor.app} and subject = ${actor.clerkUserId} and location_id = ${actor.locationId}
      and state = 'active' and intent = 'owner' and approved_at is not null and verified`;
  return request ? suggestedAction(actor.app, request.goal) : null;
}

type Basics = {
  name: string; timeZone: string; firstAction: FirstAction; mode: "manual" | "ai" | "later";
  version: number; previousName: string | null; previousTimeZone: string | null;
};

const changed = () => new OnboardingError("Your business details changed. Reload this page to see the saved details.");

/** Commit both canonical fields with the versioned onboarding document, or save neither. */
export async function saveBasics(actor: Actor, input: Basics) {
  const name = input.name.trim().replace(/\s+/g, " ");
  const timeZone = input.timeZone.trim();
  if (!name || name.length > 100) throw new OnboardingError("Enter a business name of up to 100 characters.");
  if (!validTimeZone(timeZone)) throw new OnboardingError("Enter a time zone such as Europe/London.");
  try {
    await db.$transaction(async tx => {
      if (!actor.dbUserId || !await ownerAction(actor, tx)) throw new OnboardingError("Sign in as the business owner to complete setup.");
      const scope = { tx, scopeType: "LOCATION" as const, scopeId: actor.locationId, domain: SETTINGS_DOMAINS.LOCATION_ONBOARDING };
      const doc = await settingsService.getDocument(scope);
      const state = onboardingStateSchema.parse(doc?.payload ?? {});
      if ((doc?.version ?? 0) !== input.version || state.status === "done") throw changed();
      const saved = await tx.location.updateMany({
        where: {
          id: actor.locationId, authRealm: actor.app, name: input.previousName, timeZone: input.previousTimeZone,
          users: { some: { id: actor.dbUserId, clerkId: actor.clerkUserId, authRealm: actor.app } },
          userRoles: { some: { userId: actor.dbUserId, role: "ADMIN" } },
        },
        data: { name, timeZone },
      });
      if (!saved.count) throw changed();
      const next = {
        ...state, firstAction: input.firstAction, suggestedName: null, suggestedTimeZone: null,
        startedAt: state.startedAt ?? new Date().toISOString(),
        status: input.mode === "ai" ? "in_progress" as const : state.status,
      };
      await settingsService.upsertDocument({
        ...scope, expectedVersion: input.version, actorUserId: actor.dbUserId,
        payload: input.mode === "manual" ? finish(next) : next,
      });
    });
  } catch (error) {
    if (error instanceof SettingsVersionConflictError) throw changed();
    throw error;
  }
}
