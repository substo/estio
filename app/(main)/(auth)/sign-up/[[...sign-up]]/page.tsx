import { headers } from "next/headers";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { policy } from "@/lib/access/store";
import { AuthFrame } from "@/components/wrapper/auth-frame";
import { FormScope } from "@/components/form";
import { RequestForm, LeaveAccount } from "./form";
import SignUpPage from "./signup";
export default async function Registration({
  searchParams,
  params,
}: {
  searchParams: Promise<Record<string, string>>;
  params: Promise<{ "sign-up"?: string[] }>;
}) {
  const realm = resolveHostBrand(
    (await headers()).get("host"),
    getHostBrandConfig(),
  );
  if (realm === "tenant") return <SignUpPage />;
  const query = await searchParams;
  const { mode } = await policy(realm);
  if (
    !query.access &&
    !query.reply &&
    (mode === "open" ||
      (mode !== "closed" &&
        (query.__clerk_ticket || (await params)["sign-up"]?.length)))
  )
    return <SignUpPage />;
  return (
    <FormScope>
      <AuthFrame>
        <section className="mx-auto grid max-w-md gap-4 px-5 py-10">
          <p className="fm-eyebrow">{realm} · Private beta</p>
          <h1 className="fm-title">
            {mode === "approval" || query.reply
              ? "Request early access"
              : mode === "invite"
                ? "Invitation only"
                : "Registration unavailable"}
          </h1>
          {query.access && (
            <p>
              This account does not have access. Contact the team if you already
              have approval.
            </p>
          )}
          {mode === "approval" || query.reply ? (
            <RequestForm />
          ) : (
            <p>Use your invitation email or return later.</p>
          )}
          {query.access && <LeaveAccount />}
          <a href="/sign-in" className="underline">
            Sign in to an existing account
          </a>
        </section>
      </AuthFrame>
    </FormScope>
  );
}
