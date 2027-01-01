import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { FormScope } from "@/components/form";
import { AuthFrame } from "@/components/wrapper/auth-frame";
import { LeaveAccount } from "@/app/(main)/(auth)/sign-up/[[...sign-up]]/form";

export default async function AccessHelp({
  searchParams,
}: {
  searchParams: Promise<{ restricted?: string }>;
}) {
  const realm = await getRequestAuthRealm();
  const restricted = (await searchParams).restricted === "1";
  return (
    <FormScope>
      <AuthFrame>
        <section className="mx-auto grid w-full max-w-md gap-5 px-5 py-8">
          <p className="fm-eyebrow">{realm === "estio" ? "Estio" : "Substo"}</p>
          <h1 className="fm-title fm-title--compact">
            {restricted
              ? "This account does not have access"
              : "We couldn’t finish setting up your account"}
          </h1>
          <p>
            {restricted
              ? "Contact support to review your access."
              : "Try again or contact support. You do not need to apply again."}
          </p>
          {!restricted && (
            <a
              className="fm-link"
              href={realm === "estio" ? "/admin" : "/studio"}
            >
              Retry
            </a>
          )}
          <a className="fm-link" href="/support">
            Get help
          </a>
          <LeaveAccount />
        </section>
      </AuthFrame>
    </FormScope>
  );
}
