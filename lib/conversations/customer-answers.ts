import { z } from "zod";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";

// Dedicated document. Restoring reply rules cannot restore a revoked approval.
export function customerAnswerDocument(locationId: string) {
    return { scopeType: "LOCATION" as const, scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_CUSTOMER_ANSWERS };
}

export const answerLimit = 12;
const answer = z.object({
    topic: z.string().trim().min(1).max(100),
    text: z.string().trim().min(1).max(2000),
}).strict();

export const answerCollection = z.object({
    expiresAt: z.string().datetime(),
    entries: z.array(answer).min(1).max(answerLimit).refine(rows => {
        const topics = rows.map(row => row.topic.normalize("NFKC").toLowerCase().replace(/\s+/g, " "));
        return new Set(topics).size === rows.length;
    }, "Give each answer a different topic."),
}).strict();

export const customerAnswersSchema = z.discriminatedUnion("status", [
    z.object({ status: z.literal("revoked") }).strict(),
    answerCollection.extend({
        status: z.literal("approved"),
        audience: z.literal("customers"),
        app: z.enum(["estio", "substo"]),
        locationId: z.string().min(1),
        approvedAt: z.string().datetime(),
        approvedBy: z.string().min(1),
    }).strict(),
]);

export type AnswerCollection = z.infer<typeof answerCollection>;
export type AnswerChange = { action: "approve"; collection: AnswerCollection } | { action: "revoke" };

export function approvedCollection(value: unknown, app: string, locationId: string) {
    const result = customerAnswersSchema.safeParse(value);
    if (!result.success || result.data.status !== "approved") return null;
    const data = result.data;
    if (data.app !== app || data.locationId !== locationId || Date.parse(data.approvedAt) > Date.now() ||
        Date.parse(data.approvedAt) >= Date.parse(data.expiresAt)) return null;
    return data;
}
