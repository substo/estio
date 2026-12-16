"use client";

import { useRef, useState, type ReactNode, type TouchEvent } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Trash2 } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";

type SessionCardProps = {
    id: string;
    trashed: boolean;
    openSession: boolean;
    trashDays: number;
    details: ReactNode;
    badges: ReactNode;
};

export function SessionCard({ id, trashed, openSession, trashDays, details, badges }: SessionCardProps) {
    const router = useRouter();
    const touchStart = useRef<{ x: number; y: number } | null>(null);
    const suppressNextClick = useRef(false);
    const [revealed, setRevealed] = useState(false);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    const canSwipe = !trashed && !openSession;

    function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
        suppressNextClick.current = false;
        touchStart.current = null;
        if (!canSwipe || dialogOpen || event.touches.length !== 1) return;
        touchStart.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    }

    function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
        const start = touchStart.current;
        touchStart.current = null;
        if (!start || event.changedTouches.length !== 1) return;
        const dx = event.changedTouches[0].clientX - start.x;
        const dy = event.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
        event.preventDefault(); // A swipe starting on the session link must not open it.
        suppressNextClick.current = true;
        setRevealed(dx < 0);
    }

    async function updateSession() {
        if (pending) return;
        setPending(true);
        setError("");
        try {
            const response = await fetch(`/api/viewings/sessions/${encodeURIComponent(id)}/trash`, {
                method: trashed ? "DELETE" : "POST",
                ...(!trashed && openSession ? {
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ endOpen: true }),
                } : {}),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Could not update session.");
            setDialogOpen(false);
            setRevealed(false);
            router.refresh();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not update session.");
            if (!trashed) router.refresh();
        } finally {
            setPending(false);
        }
    }

    function handleAction() {
        setError("");
        if (trashed) {
            void updateSession();
        } else {
            setDialogOpen(true);
        }
    }

    const actionLabel = trashed ? "Restore session" : openSession ? "End and move to Trash" : "Move to Trash";
    return (
        <div className="relative overflow-hidden" style={{ borderRadius: "var(--form-radius-field)" }}>
            {canSwipe && (
                <FormButton
                    variant="danger"
                    aria-label="Move session to Trash"
                    aria-hidden={!revealed}
                    tabIndex={revealed ? 0 : -1}
                    disabled={pending}
                    className="absolute inset-y-0 right-0 w-[88px] rounded-none"
                    icon={<Trash2 aria-hidden="true" />}
                    onClick={handleAction}
                >
                    Delete
                </FormButton>
            )}
            <div
                className={`fm-panel relative flex flex-col gap-2 transition-transform duration-200 sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${revealed ? "-translate-x-[88px]" : ""} ${canSwipe ? "touch-pan-y" : ""}`}
                onTouchStart={handleTouchStart}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={() => { touchStart.current = null; }}
                onClickCapture={(event) => {
                    if (suppressNextClick.current) {
                        suppressNextClick.current = false;
                        event.preventDefault();
                        event.stopPropagation();
                        return;
                    }
                    if (revealed) {
                        event.preventDefault();
                        event.stopPropagation();
                        setRevealed(false);
                    }
                }}
            >
                <div className="min-w-0 grid gap-1">{details}</div>
                <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
                    {badges}
                    <FormButton
                        variant="ghost"
                        size="icon"
                        loading={pending}
                        aria-label={actionLabel}
                        title={actionLabel}
                        className="ml-auto sm:ml-0"
                        icon={trashed ? <RotateCcw aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                        onClick={handleAction}
                    />
                </div>
                {trashed && error && <p role="alert" className="fm-meta sm:basis-full" style={{ color: "var(--form-danger)" }}>{error}</p>}
            </div>

            {!trashed && (
                <FormDialog
                    open={dialogOpen}
                    onOpenChange={(open) => {
                        if (pending) return;
                        setDialogOpen(open);
                        if (!open) setError("");
                    }}
                    title="Move session to Trash?"
                    description={<>
                        {openSession ? "This session is still open. Moving it to Trash ends it for everyone and stops new live connections. " : ""}
                        You can restore it from Trash for {trashDays} days. After that, its content is removed.
                    </>}
                    actions={<>
                        <FormButton variant="surface" disabled={pending} onClick={() => setDialogOpen(false)}>Cancel</FormButton>
                        <FormButton variant="danger" loading={pending} onClick={() => void updateSession()}>
                            {openSession ? "End and move to Trash" : "Move to Trash"}
                        </FormButton>
                    </>}
                >
                    {error && <p role="alert" className="fm-meta" style={{ color: "var(--form-danger)" }}>{error}</p>}
                </FormDialog>
            )}
        </div>
    );
}
