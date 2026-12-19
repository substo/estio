import { notFound } from "next/navigation";
import { getEstioWebsiteSessionLocation } from "@/lib/public-data";
import { headers } from "next/headers";
import { getHostOrigin } from "@/lib/auth/host-brand";
import db from "@/lib/db";
import { hashViewingSessionToken } from "@/lib/viewings/sessions/security";
import { ClientSessionView } from "@/app/(public)/[domain]/viewings/session/[token]/_components/client-session-view";

export const dynamic = "force-dynamic";

export default async function PublicViewingSessionPage(
    { params }: { params: Promise<{ domain: string; token: string }> }
) {
    const { domain, token } = await params;
    const normalizedDomain = String(domain || "").trim();
    const normalizedToken = String(token || "").trim();
    if (!normalizedDomain || !normalizedToken) notFound();

    const origin = getHostOrigin((await headers()).get("host"));
    if (!origin || new URL(origin).hostname !== normalizedDomain) notFound();
    const locationId = await getEstioWebsiteSessionLocation(normalizedDomain);
    if (!locationId) notFound();

    const session = await db.viewingSession.findFirst({
        where: {
            sessionLinkTokenHash: hashViewingSessionToken(normalizedToken),
            locationId,
            deletedAt: null,
        },
        select: {
            id: true,
            status: true,
            mode: true,
            sessionKind: true,
            participantMode: true,
            transportStatus: true,
            liveProvider: true,
            clientName: true,
            clientLanguage: true,
            agentLanguage: true,
            primaryProperty: {
                select: {
                    title: true,
                    reference: true,
                },
            },
            agent: {
                select: {
                    name: true,
                    firstName: true,
                    lastName: true,
                },
            },
        },
    });
    if (!session) notFound();

    return (
        <ClientSessionView
            token={normalizedToken}
            preview={{
                id: session.id,
                clientName: session.clientName || null,
                status: session.status,
                mode: session.mode,
                sessionKind: session.sessionKind,
                participantMode: session.participantMode,
                transportStatus: session.transportStatus,
                liveProvider: session.liveProvider || null,
                clientLanguage: session.clientLanguage || null,
                agentLanguage: session.agentLanguage || null,
                property: session.primaryProperty ? {
                    title: session.primaryProperty.title,
                    reference: session.primaryProperty.reference || null,
                } : null,
                agent: {
                    name: session.agent.name || [session.agent.firstName, session.agent.lastName].filter(Boolean).join(" ") || "Agent",
                },
            }}
        />
    );
}
