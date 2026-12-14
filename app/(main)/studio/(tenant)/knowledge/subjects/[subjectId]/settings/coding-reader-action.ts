"use server";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod/v4";
import { getStudioAccess } from "@/lib/studio/access";
import { codingReaderId } from "@/lib/studio/knowledge-coding-contract";
import { StudioDbError } from "@/lib/studio/db";
import { manageCodingGrant, type CodingGrant } from "@/lib/studio/knowledge-coding-server";

const change = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("issue") }),
  z.strictObject({ action: z.literal("rotate"), id: codingReaderId }),
  z.strictObject({ action: z.literal("revoke"), id: codingReaderId }),
]);

export type CodingGrantChange = z.infer<typeof change>;
export type CodingGrantResult = { grant: CodingGrant; token: string | null } | { error: string };

export async function changeCodingReaderGrant(locationId: string, subjectId: string, input: CodingGrantChange): Promise<CodingGrantResult> {
  const validated = change.safeParse(input);
  if (!validated.success || !codingReaderId.safeParse(subjectId).success) return { error: "Invalid reader request." };
  const [access, session] = await Promise.all([getStudioAccess(locationId), auth()]);
  if (!access || access.userId !== session.userId || access.role !== "ADMIN" || session.actor) {
    return { error: "Use your own Location admin account to manage reader access." };
  }

  try {
    const command = validated.data;
    const result = await manageCodingGrant(access, subjectId, command.action, "id" in command ? command.id : null);
    if (result.grant) return { grant: result.grant, token: result.token };
  } catch (error) {
    if (error instanceof StudioDbError) {
      if (error.status === 403) return { error: "Reader access is no longer available to this account." };
      if (error.status === 409) return { error: "The grant changed. Check its current state and try again." };
      if (error.status === 404) return { error: "This subject is unavailable for coding-agent access." };
    }
  }
  return { error: "Studio could not confirm the change. Check the current grant and try again." };
}
