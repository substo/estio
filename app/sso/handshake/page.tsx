import { auth, clerkClient } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { SsoStatus } from "@/app/(main)/sso/_components/sso-status";
import { resolveSsoHandshakeTarget } from "@/lib/auth/sso-handshake-target";

export default async function SSOHandshakePage({
    searchParams,
}: {
    searchParams: Promise<{ redirect_url?: string }>;
}) {
    const { userId } = await auth();
    const { redirect_url } = await searchParams;

    // 1. If not logged in, Clerk middleware should have intercepted this.
    // But double check to be safe.
    if (!userId) {
        return redirect("/sign-in");
    }

    // 2. Validate redirect_url
    if (!redirect_url) {
        return <SsoStatus tone="error" title="This sign-in link is missing its destination." />;
    }

    // Only verified tenant public-site domains may receive a ticket.
    const targetUrl = await resolveSsoHandshakeTarget(redirect_url);
    if (!targetUrl) {
        console.warn(`SSO handshake rejected target host: ${safeHostname(redirect_url)}`);
        return <SsoStatus tone="error" title="This sign-in link is not valid." />;
    }

    let verifyUrl: string;

    try {
        // 3. Generate Ticket
        const client = await clerkClient();
        const token = await client.signInTokens.createSignInToken({
            userId,
            expiresInSeconds: 60, // Short-lived ticket
        });

        // 4. Construct verification URL
        const vUrl = new URL("/sso/verify", targetUrl.origin);
        vUrl.searchParams.set("ticket", token.token);
        vUrl.searchParams.set("redirect_url", targetUrl.pathname + targetUrl.search);

        verifyUrl = vUrl.toString();
    } catch (error: unknown) {
        console.error("SSO Handshake Error:", error instanceof Error ? error.message : "Unknown error");
        return <SsoStatus tone="error" title="Could not sign you in. Try again later." />;
    }

    return redirect(verifyUrl);
}

function safeHostname(raw: string): string {
    try {
        return new URL(raw).hostname;
    } catch {
        return "(unparseable)";
    }
}
