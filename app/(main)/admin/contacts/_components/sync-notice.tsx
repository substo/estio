import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SyncNoticeTone = "synced" | "error" | "notice";

const TONE_CLASS: Record<SyncNoticeTone, string> = {
    synced: "bg-form-added-bg text-form-added-text",
    error: "bg-form-soft text-form-danger",
    notice: "bg-form-notice-bg text-form-notice",
};

/** One status banner for the contact sync dialogs (Google and Outlook). */
export function SyncNotice({ tone, title, icon, action, children, className }: {
    tone: SyncNoticeTone;
    title: string;
    icon?: ReactNode;
    /** Trailing control, such as a button. */
    action?: ReactNode;
    children?: ReactNode;
    className?: string;
}) {
    return (
        <div className={cn("flex items-center gap-2 rounded-lg p-3 text-sm", TONE_CLASS[tone], className)}>
            {icon && <span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5" aria-hidden="true">{icon}</span>}
            <div className="min-w-0 flex-1">
                <span className="block font-semibold">{title}</span>
                {children}
            </div>
            {action}
        </div>
    );
}
