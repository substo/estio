"use server";

import db from "@/lib/db";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { z } from "zod";

// Keep the email out of URLs, history and pagination. A matching address in
// another edition is a separate identity. Only list explicit memberships.
export async function findMemberships(email: string, edition: string) {
  if (!await getPlatformAdminContext()) return { error: "Platform access required." } as const;
  const parsed = z.object({
    email: z.string().trim().max(254).email(), edition: z.enum(["estio", "substo", "all"]),
  }).safeParse({ email, edition });
  if (!parsed.success) return { error: "Enter the complete email address and choose an edition." } as const;
  const realms = parsed.data.edition === "all" ? ["estio","substo"] as const : [parsed.data.edition];
  // Prisma insensitive equality can use ILIKE. Escape SQL pattern characters.
  const literal = parsed.data.email.replace(/[\\%_]/g, "\\$&");
  const rows = await db.userLocationRole.findMany({
    where: { OR: realms.map(authRealm => ({
      user: {authRealm, email:{equals:literal, mode:"insensitive" as const}},
      location: {authRealm}
    })) },
    select: {location:{select:{id:true, name:true, authRealm:true}}},
    orderBy: [{location:{name:"asc"}},{locationId:"asc"}], take:51,
  });
  return { matches:rows.slice(0,50).map(r=>r.location), partial:rows.length>50 } as const;
}
