import { auth } from "@clerk/nextjs/server";
import { BrandExperience } from "@/components/wrapper/brand-experience";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { safeReferral } from "@/lib/access/application";
import { policy } from "@/lib/access/store";
import { AccessScreen } from "../screen";
import SignUpPage from "./signup";

export default async function Registration({
  searchParams,
  params,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  params: Promise<{ "sign-up"?: string[] }>;
}) {
  const realm = resolveHostBrand((await headers()).get("host"), getHostBrandConfig());
  if (realm === "tenant") return <SignUpPage />;
  const query = await searchParams;
  const { mode } = await policy(realm);
  const clerkPath = Boolean(query.__clerk_ticket || (await params)["sign-up"]?.length);
  // Old question emails still go to verification, never to an application POST.
  if (!clerkPath && query.reply) redirect("/sign-up/reply");
  if (!query.access && (mode === "open" || (mode !== "closed" && clerkPath))) {
    const signedIn = Boolean(query.__clerk_ticket && (await auth()).userId);
    return (
      <BrandExperience brand={realm}>
        <SignUpPage recovery switchAccount={signedIn} />
      </BrandExperience>
    );
  }
  return (
    <AccessScreen
      realm={realm}
      purpose="apply"
      mode={mode}
      referral={safeReferral(query.ref) || safeReferral(query.utm_source)}
      wrongAccount={Boolean(query.access)}
    />
  );
}
