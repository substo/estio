import { z } from "zod";

export const macPermission = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }).strict(),
  z
    .object({
      status: z.literal("approved"),
      app: z.enum(["estio", "substo"]),
      locationId: z.string().min(1),
      deviceId: z.string().uuid(),
      owner: z.string().min(1),
      provider: z.enum(["codex", "claude"]),
      approvedBy: z.string().min(1),
      approvedAt: z.string().datetime(),
    })
    .strict(),
]);

const id = z.string().min(1).max(256);
export const macTarget = z
  .object({
    locationId: id,
    accountId: id,
    conversationId: id,
    contactId: id,
    latestMessageId: id,
    channel: z.enum(["SMS", "Email", "WhatsApp", "SMS_RELAY"]).optional(),
  })
  .strict();
export type MacTarget = z.infer<typeof macTarget>;
export const macStart = z
  .object({
    consent: z.literal(true),
    token: z.string().regex(/^[a-f0-9]{64}$/),
    requestId: z.string().uuid(),
  })
  .strict();
export const macPrompt = "conversations.single-message.v1";
const model = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/);
const provider = z.enum(["codex", "claude"]);
export const macInput = z
  .object({
    consent: z.literal(true),
    requestId: z.string().uuid(),
    promptVersion: z.literal(macPrompt),
    deviceId: z.string().uuid(),
    configVersion: z.number().int().positive(),
    expiresAt: z.string().datetime({ offset: true }),
    message: z.string().trim().min(1).max(1500),
    style: z.string().max(800),
    procedure: z.string().min(1).max(1800),
    provider,
    model: model.nullable(),
  })
  .strict();
const count = z.number().int().min(0).max(1_000_000);
export const macOutput = z.object({ reply: z.string().trim().min(1).max(850) }).strict();
export const macResult = z
  .object({
    replyDraftVersion: z.literal(1),
    requestId: z.string().uuid(),
    promptVersion: z.literal(macPrompt),
    output: macOutput,
    executionUsage: z
      .object({
        provider,
        model,
        funding: z.literal("subscription"),
        elapsedMs: count,
        inputTokens: count.nullable(),
        outputTokens: count.nullable(),
        cachedTokens: count.nullable(),
      })
      .strict(),
  })
  .strict();
export type MacStatus = {
  status: "queued" | "running" | "failed" | "unknown" | "cancelled" | "completed";
  reply?: string;
};
