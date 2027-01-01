import db from "@/lib/db";
import { verifyPublicSignupLocationToken } from "@/lib/jwt-utils";
import {
  realmHandlesTenantContacts,
  verifyClerkBusinessWebhook,
} from "@/lib/auth/clerk-business-webhook";

export async function POST(req: Request) {
  const verified = await verifyClerkBusinessWebhook(req);
  if (verified instanceof Response) return verified;
  const { realm, event } = verified;

  // Clerk can deliver user.created after removal or a later role change.
  // Never create a business identity or grant a role from a webhook.
  if (!realmHandlesTenantContacts(realm)) return new Response(null);
  if (event.type === "user.created") {
    const {
      id,
      unsafe_metadata,
      email_addresses,
      primary_email_address_id,
      first_name,
      last_name,
    } = event.data;
    const locationId = unsafe_metadata?.locationId;
    const token = unsafe_metadata?.locationToken;
    const email = email_addresses.find(
      (e) =>
        e.id === primary_email_address_id &&
        e.verification?.status === "verified",
    )?.email_address;
    if (!email || typeof locationId !== "string" || typeof token !== "string")
      return new Response(null);
    try {
      if (verifyPublicSignupLocationToken(token).locationId !== locationId)
        return new Response(null);
    } catch {
      return new Response(null);
    }
    const location = await db.location.findFirst({
      where: { id: locationId, authRealm: realm },
      select: { id: true },
    });
    if (!location) return new Response(null);
    await db.contact.upsert({
      where: { clerkUserId: id },
      update: {},
      create: {
        location: { connect: { id: location.id } },
        clerkUserId: id,
        name: [first_name, last_name].filter(Boolean).join(" "),
        email,
        status: "new",
        leadSource: "Website Sign Up",
        leadStage: "New Lead",
      },
      select: { id: true },
    });
  } else if (event.type === "user.updated") {
    const { id, phone_numbers } = event.data;
    const phone = phone_numbers.find(
      (p) => p.verification?.status === "verified",
    )?.phone_number;
    if (phone)
      await db.contact.updateMany({
        where: { clerkUserId: id, location: { authRealm: realm } },
        data: { phone },
      });
  }
  return new Response(null);
}
