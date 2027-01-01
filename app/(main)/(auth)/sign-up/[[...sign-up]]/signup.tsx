"use client";
import { AuthFrame } from "@/components/wrapper/auth-frame";
import config from "@/config";
import { SignUp, SignOutButton } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormScope } from "@/components/form";
import { formClerkAppearanceFor } from "@/lib/auth/clerk-appearance";
import { useBrandExperience } from "@/components/wrapper/brand-experience";
import { useTheme } from "next-themes";

export default function SignUpPage({
  recovery = false,
  switchAccount = false,
}: {
  recovery?: boolean;
  switchAccount?: boolean;
}) {
  const router = useRouter();
  const brand = useBrandExperience();
  const { resolvedTheme } = useTheme();
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    if (!config?.auth?.enabled) {
      router.back();
    }
  }, [router]);

  // Prevent hydration mismatch by only rendering Clerk components after mount
  useEffect(() => {
    setIsMounted(true);
  }, []);

  return (
    <FormScope>
      <AuthFrame>
        <div className="flex min-h-[60vh] w-full flex-col items-center justify-center gap-5 px-4 py-10">
          {switchAccount ? (
            <section className="grid max-w-md gap-3">
              <h1 className="fm-title fm-title--compact">An account is already open</h1>
              <p>
                To use a different account, sign out. Then reopen the invitation from your
                email.
              </p>
              <SignOutButton redirectUrl="/sign-up/status">
                <button className="fm-btn fm-btn--primary">Sign out</button>
              </SignOutButton>
              <a className="fm-link" href="/sign-in">
                Continue with this account
              </a>
            </section>
          ) : isMounted ? (
            <SignUp appearance={formClerkAppearanceFor(resolvedTheme, brand)} />
          ) : (
            <span className="fm-spinner" role="status" aria-label="Loading" />
          )}
          {recovery && (
            <nav aria-label="Invitation help" className="grid gap-2 text-center text-sm">
              <a className="fm-link" href="/sign-up/status">
                Lost or expired invitation? Check your request
              </a>
              <a className="fm-link" href="/support">
                Get help
              </a>
              <div className="flex justify-center gap-4">
                <a className="fm-link" href="/privacy-policy">
                  Privacy
                </a>
                <a className="fm-link" href="/terms-of-service">
                  Terms
                </a>
              </div>
            </nav>
          )}
        </div>
      </AuthFrame>
    </FormScope>
  );
}
