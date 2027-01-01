import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { BrandExperience } from "@/components/wrapper/brand-experience";
import { AuthFrame } from "@/components/wrapper/auth-frame";
import { FormScope } from "@/components/form";
import { appName, type Purpose } from "@/lib/access/application";
import type { Realm, Policy } from "@/lib/access/store";
import { RequestForm, LeaveAccount } from "./[[...sign-up]]/form";

export async function RecoveryScreen({ purpose }: { purpose: "status" | "reply" }) {
  const realm = resolveHostBrand((await headers()).get("host"), getHostBrandConfig());
  if (realm === "tenant") notFound();
  return <AccessScreen realm={realm} purpose={purpose} />;
}

function AccessLinks() {
  return (
    <nav aria-label="Help and policies" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <a className="fm-link" href="/support">
        Get help
      </a>
      <a className="fm-link" href="/privacy-policy">
        Privacy
      </a>
      <a className="fm-link" href="/terms-of-service">
        Terms
      </a>
    </nav>
  );
}

export function AccessScreen({
  realm,
  purpose,
  mode,
  referral,
  wrongAccount,
}: {
  realm: Realm;
  purpose: Purpose;
  mode?: Policy["mode"];
  referral?: string;
  wrongAccount?: boolean;
}) {
  const canApply = mode === "approval";
  return (
    <BrandExperience brand={realm}>
      <FormScope>
        <AuthFrame>
          <section className="mx-auto grid w-full min-w-0 max-w-md gap-5 px-5 py-8 [overflow-wrap:anywhere]">
            <div className="grid gap-2">
              <p className="fm-eyebrow">{appName[realm]} · Private beta</p>
              <h1 className="fm-title fm-title--compact">
                {purpose === "status"
                  ? "Check your request"
                  : purpose === "reply"
                    ? "Reply to a question"
                    : canApply
                      ? "Request early access"
                      : mode === "invite"
                        ? "Invitation only"
                        : mode === "open"
                          ? "Check your account"
                          : "Registration paused"}
              </h1>
            </div>
            {wrongAccount && (
              <div className="grid gap-2">
                <p>
                  This account does not have access. Sign out to use the email address from
                  your invitation.
                </p>
                <LeaveAccount />
              </div>
            )}
            {purpose !== "apply" || canApply ? (
              <RequestForm realm={realm} purpose={purpose} referral={referral} />
            ) : (
              <p>
                {mode === "invite"
                  ? "Open the link in your invitation email."
                  : mode === "open"
                    ? "Sign out before you create another account."
                    : "We’re not accepting new accounts right now."}
              </p>
            )}
            <nav aria-label="Account" className="grid justify-items-start gap-3 text-sm">
              {purpose !== "status" && (
                <a className="fm-link" href="/sign-up/status">
                  Check your request or recover an invitation
                </a>
              )}
              {purpose !== "apply" && (
                <a className="fm-link" href="/sign-up">
                  Back to sign up
                </a>
              )}
              <a className="fm-link" href="/sign-in">
                Sign in to an existing account
              </a>
            </nav>
            <AccessLinks />
          </section>
        </AuthFrame>
      </FormScope>
    </BrandExperience>
  );
}
