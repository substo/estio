"use server";
import { headers } from "next/headers";
import { after } from "next/server";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { handleRequest } from "@/lib/access/recovery";
import { sweep } from "@/lib/access/mail";

export async function requestAccess(_: string, data: FormData) {
  const h = await headers();
  const realm = resolveHostBrand(h.get("host"), getHostBrandConfig());
  if (realm === "tenant") return "Unavailable";
  try {
    const result = await handleRequest(realm, data);
    if (result === "done" || (typeof result === "object" && result.state === "queued"))
      after(async () => {
        await sweep();
      });
    return result;
  } catch {
    return "We couldn’t complete that step. Try again or check your request.";
  }
}
