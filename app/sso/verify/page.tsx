'use client';

import { useSignIn } from "@clerk/nextjs";
import { useSearchParams, useRouter } from "next/navigation";
import { useEffect, useState, Suspense } from "react";
import { SsoStatus } from "@/app/(main)/sso/_components/sso-status";

type VerifyState =
    | { kind: "waiting" }
    | { kind: "missing-ticket" }
    | { kind: "failed"; message: string };

/** Accept only same-site paths. Block "//host" and "/\host" open redirects. */
function safeRedirectPath(raw: string | null): string {
    if (raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) return raw;
    return "/admin";
}

function errorMessage(error: unknown): string {
    if (typeof error === "object" && error !== null) {
        const clerkErrors = (error as { errors?: unknown }).errors;
        if (Array.isArray(clerkErrors)) {
            const first: unknown = clerkErrors[0];
            if (typeof first === "object" && first !== null) {
                const message = (first as { message?: unknown }).message;
                if (typeof message === "string" && message) return message;
            }
        }
    }
    if (error instanceof Error && error.message) return error.message;
    return "Unknown error.";
}

function VerifyContent() {
    const { signIn, isLoaded, setActive } = useSignIn();
    const searchParams = useSearchParams();
    const router = useRouter();
    const [state, setState] = useState<VerifyState>({ kind: "waiting" });

    useEffect(() => {
        if (!isLoaded) return;

        const verifyTicket = async () => {
            const ticket = searchParams.get("ticket");
            const redirectUrl = safeRedirectPath(searchParams.get("redirect_url"));

            if (!ticket) {
                setState({ kind: "missing-ticket" });
                return;
            }

            try {
                // Check if already signed in, maybe skip?
                // For now, assume ticket exchange is needed.

                const res = await signIn.create({
                    strategy: "ticket",
                    ticket,
                });

                if (res.status === "complete") {
                    await setActive({ session: res.createdSessionId });
                    router.push(redirectUrl);
                } else {
                    setState({ kind: "failed", message: `Verification incomplete (${res.status}).` });
                }
            } catch (err: unknown) {
                console.error("SSO Verification Error:", errorMessage(err));
                setState({ kind: "failed", message: errorMessage(err) });
            }
        };

        verifyTicket();
    }, [isLoaded, searchParams, router, signIn, setActive]);

    if (state.kind === "missing-ticket") {
        return <SsoStatus tone="error" title="This sign-in link is missing its ticket." />;
    }
    if (state.kind === "failed") {
        return <SsoStatus tone="error" title="Sign-in failed" body={state.message} />;
    }
    return <SsoStatus tone="waiting" title="Signing you in…" />;
}

export default function SSOVerifyPage() {
    return (
        <Suspense fallback={<SsoStatus tone="waiting" title="Signing you in…" />}>
            <VerifyContent />
        </Suspense>
    );
}
