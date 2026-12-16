import Link from "next/link";
import { getStudioAccess } from "@/lib/studio/access";
import { getLocationContext } from "@/lib/auth/location-context";
import db from "@/lib/db";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { QuickAssistStartButton } from "@/app/(main)/admin/viewings/sessions/_components/quick-assist-start-button";
import { VIEWING_SESSION_KINDS, VIEWING_SESSION_MODES, VIEWING_SESSION_QUICK_START_SOURCES } from "@/lib/viewings/sessions/types";
import { SessionCard } from "@/app/(main)/admin/live-assist/_components/session-card";
import { VIEWING_SESSION_TRASH_DAYS } from "@/lib/viewings/sessions/trash";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 20;

type PageProps = {
    searchParams: Promise<{ filter?: string; page?: string; label?: string }>;
};

function formatSessionKindLabel(value: string) {
    if (value === VIEWING_SESSION_KINDS.listenOnly) return "Transcribe";
    if (value === VIEWING_SESSION_KINDS.twoWayInterpreter) return "Translate";
    if (value === VIEWING_SESSION_KINDS.quickTranslate) return "Ask AI";
    return "Viewing";
}

export default async function ViewingSessionsIndexPage({ searchParams }: PageProps) {
    const params = await searchParams;
    const filter = params.filter === "unlinked" ? "unlinked" : params.filter === "trash" ? "trash" : "all";
    const labelFilter = filter === "trash" ? "" : String(params.label || "").trim().slice(0, 80);
    const requestedPage = Number(params.page);
    const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const locationContext = await getLocationContext();
    const locationId = String(locationContext?.id || "").trim();

    if (!locationId) {
        return (
            <FormPage width="page">
                <EmptyState title="Choose a Location first">Live Assist sessions belong to a Location. Pick one, then come back to start or review sessions.</EmptyState>
            </FormPage>
        );
    }

    const [sessions, labelOptions] = await Promise.all([db.viewingSession.findMany({
        where: {
            locationId,
            sessionKind: {
                in: [
                    VIEWING_SESSION_KINDS.quickTranslate,
                    VIEWING_SESSION_KINDS.listenOnly,
                    VIEWING_SESSION_KINDS.twoWayInterpreter,
                ],
            },
            deletedAt: filter === "trash" ? { not: null } : null,
            ...(filter === "trash" ? { trashPurgedAt: null } : {}),
            ...(filter === "unlinked" ? {
                assignmentStatus: "unassigned",
                savePolicy: { not: "discard_on_close" },
            } : {}),
            ...(labelFilter ? { label: labelFilter } : {}),
        },
        orderBy: filter === "trash" ? [{ deletedAt: "desc" }, { id: "desc" }] : [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE + 1,
        select: {
            id: true,
            updatedAt: true,
            deletedAt: true,
            sessionKind: true,
            participantMode: true,
            status: true,
            transportStatus: true,
            assignmentStatus: true,
            savePolicy: true,
            label: true,
            clientName: true,
            contact: { select: { name: true, firstName: true } },
            primaryProperty: { select: { title: true } },
        },
    }), db.viewingSession.findMany({
        where: {
            locationId,
            deletedAt: null,
            label: { not: null },
            sessionKind: { in: [VIEWING_SESSION_KINDS.quickTranslate, VIEWING_SESSION_KINDS.listenOnly, VIEWING_SESSION_KINDS.twoWayInterpreter] },
        },
        distinct: ["label"],
        select: { label: true },
        orderBy: { label: "asc" },
        take: 50,
    })]);
    const studioAccess = await getStudioAccess(locationId);
    const canConfigureLiveAssist = studioAccess?.role === "ADMIN";
    const timeZone = locationContext?.timeZone ?? studioAccess?.timeZone ?? null;
    const hasNextPage = sessions.length > PAGE_SIZE;
    const visibleSessions = sessions.slice(0, PAGE_SIZE);
    const pageHref = (targetPage: number) => {
        const query = new URLSearchParams();
        if (filter !== "all") query.set("filter", filter);
        if (labelFilter) query.set("label", labelFilter);
        if (targetPage > 1) query.set("page", String(targetPage));
        const search = query.toString();
        return `/admin/live-assist${search ? `?${search}` : ""}`;
    };
    const labelHref = (label: string) => {
        const query = new URLSearchParams();
        if (filter !== "all") query.set("filter", filter);
        if (label) query.set("label", label);
        const search = query.toString();
        return `/admin/live-assist${search ? `?${search}` : ""}`;
    };

    const chip = () => "fm-tab";
    const sessionTitle = (session: (typeof visibleSessions)[number]) => session.label || session.primaryProperty?.title || session.contact?.name || session.contact?.firstName || session.clientName || "Live Assist session";
    const statusLabel = (session: (typeof visibleSessions)[number]) => session.transportStatus === "connected" ? "Listening"
        : session.status === "active" ? "Ready"
        : session.status === "completed" || session.status === "expired" ? "Can continue"
        : session.status === "paused" ? "Paused"
        : session.status === "scheduled" ? "Scheduled"
        : "Open";

    return (
        <FormPage width="page">
            <header className="fm-page-head">
                <h1 className="fm-title fm-title--compact">Live Assist</h1>
                <div className="fm-toolbar">
                    {canConfigureLiveAssist && <Link className={formButtonClass({ variant: "surface", size: "sm" })} href="/settings/live-assist?from=crm">Settings</Link>}
                    <QuickAssistStartButton
                        label="Start session"
                        locationId={locationId}
                        sessionKind={VIEWING_SESSION_KINDS.twoWayInterpreter}
                        mode={VIEWING_SESSION_MODES.assistantLiveTranslate}
                        quickStartSource={VIEWING_SESSION_QUICK_START_SOURCES.global}
                        size="sm"
                        icon="languages"
                    />
                </div>
            </header>
            <p className="fm-lead">Translate, transcribe or ask AI during a conversation. Choose the mode after you open a session. Link a contact or property when you need its context.</p>

            <nav aria-label="Filter sessions" className="fm-tabs">
                <Link href="/admin/live-assist" aria-current={filter === "all" ? "page" : undefined} className={chip()}>All</Link>
                <Link href="/admin/live-assist?filter=unlinked" aria-current={filter === "unlinked" ? "page" : undefined} className={chip()}>Needs linking</Link>
                <Link href="/admin/live-assist?filter=trash" aria-current={filter === "trash" ? "page" : undefined} className={chip()}>Trash</Link>
            </nav>
            {filter !== "trash" && labelOptions.length > 0 && (
                <nav aria-label="Session labels" className="fm-tabs">
                    <Link href={labelHref("")} aria-current={!labelFilter ? "page" : undefined} className={chip()}>All labels</Link>
                    {labelOptions.map(({ label }) => label && <Link key={label} href={labelHref(label)} aria-current={labelFilter === label ? "page" : undefined} className={chip()}>{label}</Link>)}
                </nav>
            )}
            {filter === "trash" && <p className="fm-meta">Restore sessions within {VIEWING_SESSION_TRASH_DAYS} days. After that, content is removed. Usage totals stay in analytics.</p>}

            {visibleSessions.length === 0 ? (
                <EmptyState title={page > 1 ? "No sessions on this page" : filter === "trash" ? "Trash is empty" : filter === "unlinked" ? "Nothing needs linking" : labelFilter ? `No sessions labelled "${labelFilter}"` : "No sessions yet"}>
                    {page > 1 ? "Go back to the previous page." : filter === "trash" ? "Sessions you move to Trash wait here for restore." : filter === "unlinked" ? "Every active or saved session is linked to a contact or property." : labelFilter ? "Choose All labels to see every session." : "Start a session to translate, transcribe or ask AI. It saves as you go."}
                </EmptyState>
            ) : (
                <div className="grid gap-2">
                    {visibleSessions.map((session) => {
                        const title = sessionTitle(session);
                        return (
                            <SessionCard
                                key={session.id}
                                id={session.id}
                                trashed={filter === "trash"}
                                openSession={session.status !== "completed" && session.status !== "expired"}
                                trashDays={VIEWING_SESSION_TRASH_DAYS}
                                details={<>
                                    <div className="fm-row-title">
                                        {filter === "trash" ? title : <Link className="fm-link-strong" href={`/admin/live-assist/sessions/${session.id}?review=1`}>{title}</Link>}
                                    </div>
                                    <div className="fm-meta">
                                        {formatSessionKindLabel(session.sessionKind)} · {session.participantMode === "agent_only" ? "Private" : "Shared"} · {session.contact?.name || session.contact?.firstName || "No contact attached"}
                                    </div>
                                    <div className="fm-meta">
                                        {session.deletedAt
                                            ? <>Deleted <StudioTime value={session.deletedAt} timeZone={timeZone} /> · Restore until <StudioTime value={new Date(session.deletedAt.getTime() + VIEWING_SESSION_TRASH_DAYS * 86400000)} timeZone={timeZone} /></>
                                            : <>Updated <StudioTime value={session.updatedAt} timeZone={timeZone} /></>}
                                    </div>
                                </>}
                                badges={<>
                                    {session.assignmentStatus === "unassigned" && session.savePolicy !== "discard_on_close" && <span className="fm-tag fm-tag--warn">Needs linking</span>}
                                    <span className={`fm-tag${session.transportStatus === "connected" ? " fm-tag--ok" : ""}`}>{statusLabel(session)}</span>
                                </>}
                            />
                        );
                    })}
                </div>
            )}
            {(page > 1 || hasNextPage) && (
                <nav aria-label="Session pages" className="fm-split">
                    {page > 1 ? <Link href={pageHref(page - 1)} className={formButtonClass({ variant: "surface", size: "sm" })}>Previous</Link> : <span />}
                    <span className="fm-meta">Page {page}</span>
                    {hasNextPage ? <Link href={pageHref(page + 1)} className={formButtonClass({ variant: "surface", size: "sm" })}>Next</Link> : <span />}
                </nav>
            )}
        </FormPage>
    );
}
