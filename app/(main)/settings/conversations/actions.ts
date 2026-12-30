"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { replyDocument } from "@/lib/conversations/reply-guidance";
import { replySkills, type ReplyRules } from "@/lib/conversations/reply-rules";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { replyRulesSchema } from "@/lib/settings/schemas";
import { settingsService } from "@/lib/settings/service";
import { requireSettingsContext } from "../_components/context";

export async function saveReplyRules(locationId: string, version: number, rules: ReplyRules) {
    await assertCrmActionAllowed("settings/conversations/actions.ts", "saveReplyRules");
    const [{ app, access }, { actor }, active] = await Promise.all([requireSettingsContext(), auth(), resolveActiveLocation()]);
    if (actor || !access || !active.user || active.role !== "ADMIN" || access.role !== "ADMIN" ||
        active.location?.authRealm !== app || active.location.id !== locationId || access.locationId !== locationId) {
        return { success: false as const, error: "Open the correct workspace as an administrator to save reply settings." };
    }
    const parsed = replyRulesSchema.safeParse(rules);
    const allowed = new Set(replySkills(app).map(skill => skill.id));
    if (!Number.isSafeInteger(version) || version < 0 || !parsed.success ||
        [...parsed.data.disabledSkills, ...Object.keys(parsed.data.instructions)].some(id => !allowed.has(id))) {
        return { success: false as const, error: "Check each skill, the reminder period and the 2,000 character limit per field." };
    }
    try {
        const saved = await settingsService.upsertDocument({
            ...replyDocument(locationId), actorUserId: active.user.id, expectedVersion: version, payload: parsed.data,
        });
        revalidatePath("/settings/conversations");
        return { success: true as const, version: saved.version };
    } catch (error) {
        return { success: false as const, error: error instanceof SettingsVersionConflictError
            ? "Someone changed the reply settings. Copy your edits and reload to review the latest version."
            : "Could not confirm the save. Your edits are still here." };
    }
}
