"use client"
import { AuthFrame } from "@/components/wrapper/auth-frame";
import config from "@/config";
import { SignIn, useAuth, useClerk, useSignIn } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FormScope } from "@/components/form";
import { FormButtonLink } from "@/components/form/button";
import { formClerkAppearanceFor } from "@/lib/auth/clerk-appearance";
import { useTheme } from "next-themes";
import { useBrandExperience } from "@/components/wrapper/brand-experience";
import { safeAuthRedirect, signedInHandoff } from "@/lib/auth/host-routing-policy";

const HANDOFF_STORAGE_KEY = "substo-signed-in-handoff-at";

export function SignInContent({earlyAccess=false}:{earlyAccess?:boolean}={}) {
    const brand = useBrandExperience();
    const { resolvedTheme } = useTheme();
    const router = useRouter();
    const clerk = useClerk();
    const { isLoaded: authLoaded, isSignedIn } = useAuth();
    const { isLoaded: signInLoaded, signIn, setActive } = useSignIn();
    const [isMounted, setIsMounted] = useState(false);
    const [returnTo, setReturnTo] = useState(brand === "substo" ? "/studio" : "/admin");
    const [isProcessingTicket, setIsProcessingTicket] = useState(false);
    const [ticketError, setTicketError] = useState<string | null>(null);
    const ticketAttempted = useRef(false);
    const [handoff, setHandoff] = useState<"none" | "redirect" | "stalled">("none");

    // Prevent hydration mismatch by only rendering Clerk components after mount
    useEffect(() => {
        setReturnTo(safeAuthRedirect(new URLSearchParams(window.location.search).get("redirect_url"), brand, window.location.origin));
        setIsMounted(true);
    }, [brand]);

    useEffect(() => {
        if (!config?.auth?.enabled) {
            router.back();
        }
    }, [router]);

    useEffect(() => {
        if (!isMounted || !authLoaded || !signInLoaded || ticketAttempted.current) return;
        const params = new URLSearchParams(window.location.search);
        const ticket = params.get("__clerk_ticket");
        if (!ticket) return;

        ticketAttempted.current = true;
        setIsProcessingTicket(true);
        const ticketUrl = window.location.href;
        const redirectUrl = safeAuthRedirect(params.get("redirect_url"), brand, window.location.origin);

        void (async () => {
            try {
                if (isSignedIn) {
                    await clerk.signOut({ redirectUrl: ticketUrl });
                    return;
                }
                const result = await signIn.create({ strategy: "ticket", ticket });
                if (result.status !== "complete" || !result.createdSessionId) {
                    throw new Error("Ticket verification did not create a session.");
                }
                await setActive({ session: result.createdSessionId });
                window.location.replace(redirectUrl);
            } catch (error) {
                const clerkError = error && typeof error === "object" && "errors" in error
                    ? (error as { errors?: Array<{ longMessage?: string; message?: string }> }).errors?.[0]
                    : undefined;
                setTicketError(clerkError?.longMessage || clerkError?.message || (error instanceof Error ? error.message : "Failed to verify ticket."));
                setIsProcessingTicket(false);
            }
        })();
    }, [authLoaded, brand, clerk, isMounted, isSignedIn, setActive, signIn, signInLoaded]);

    useEffect(() => {
        if (!isMounted || !authLoaded || !isSignedIn) return;
        const params = new URLSearchParams(window.location.search);
        if (params.get("__clerk_ticket")) return;
        const stored = Number(window.sessionStorage.getItem(`${HANDOFF_STORAGE_KEY}:${returnTo}`));
        const next = signedInHandoff(brand, Number.isFinite(stored) && stored > 0 ? stored : null, Date.now());
        setHandoff(next);
        if (next !== "redirect") return;
        window.sessionStorage.setItem(`${HANDOFF_STORAGE_KEY}:${returnTo}`, String(Date.now()));
        window.location.replace(safeAuthRedirect(params.get("redirect_url"), brand, window.location.origin));
    }, [authLoaded, brand, isMounted, isSignedIn, returnTo]);

    const destination = returnTo.startsWith("/admin") ? "CRM" : "Studio";
    const Busy = ({ children }: { children: string }) => (
        <div className="flex items-center gap-2 fm-meta" role="status">
            <span className="fm-spinner" aria-hidden="true" />
            <span>{children}</span>
        </div>
    );

    return (
        <FormScope>
            <AuthFrame>
                <div className="flex min-h-[60vh] w-full flex-col items-center justify-center gap-4 px-4 py-16">
                    {ticketError ? (
                        <div role="alert" className="fm-panel fm-panel--danger max-w-md">
                            <p className="fm-h4">The user switch did not work</p>
                            <p className="fm-meta">{ticketError}</p>
                        </div>
                    ) : null}
                    {handoff === "stalled" ? (
                        <div className="grid justify-items-center gap-3 text-center">
                            <p className="fm-lead">You are signed in, but the session could not be confirmed yet.</p>
                            <FormButtonLink variant="primary" href={returnTo}>Continue to {destination}</FormButtonLink>
                        </div>
                    ) : handoff === "redirect" ? (
                        <Busy>{`Opening ${destination}…`}</Busy>
                    ) : isProcessingTicket ? (
                        <Busy>Switching user…</Busy>
                    ) : isMounted ? (
                        <><SignIn appearance={earlyAccess ? {...formClerkAppearanceFor(resolvedTheme,brand),elements:{...formClerkAppearanceFor(resolvedTheme,brand).elements,footerAction:{display:"none"}}} : formClerkAppearanceFor(resolvedTheme, brand)} {...(brand === "substo" ? { forceRedirectUrl: returnTo } : {})} />{earlyAccess && <a className="fm-btn" href="/sign-up">Request early access</a>}</>
                    ) : (
                        <span className="fm-spinner" role="status" aria-label="Loading" />
                    )}
                </div>
            </AuthFrame>
        </FormScope>
    );
}
