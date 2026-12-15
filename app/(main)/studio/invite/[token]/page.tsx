import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { resolveHostBrand, getHostBrandConfig } from "@/lib/auth/host-brand";
import { FormScope } from "@/components/form/scope";
import { formButtonClass } from "@/components/form/button";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" };

/**
 * Studio invite links are retired: people are invited to a brand from its
 * Team page and receive an email from Substo. Old links only explain that.
 */
export default async function RetiredStudioInvitationPage() {
  if (resolveHostBrand((await headers()).get("host"), getHostBrandConfig()) !== "substo") notFound();
  return (
    <FormScope>
      <main className="fm-center">
        <div style={{ display: "grid", gap: "0.9rem", maxWidth: "34rem", justifyItems: "start" }}>
          <p className="fm-meta">Substo</p>
          <h1 className="fm-title fm-title--compact">This invitation link no longer works</h1>
          <p className="fm-lead">Invitations are now sent by email from a brand&apos;s Team page. Ask the brand admin to invite you with your email address, then sign in with that address.</p>
          <Link href="/studio" className={formButtonClass({ variant: "primary" })}>Go to Substo</Link>
        </div>
      </main>
    </FormScope>
  );
}
