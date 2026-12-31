import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
    getContactReplyPreference,
    proposeReplyRule,
    saveContactReplyPreference,
} from "../reply-learning-actions";

const GUIDANCE_LIMIT = 400;

export function hasMeaningfulReplyEdit(original: string, edited: string) {
    const normalize = (text: string) => text.normalize("NFC").toLowerCase()
        .match(/[\p{L}\p{M}\p{N}]+/gu)?.join(" ");
    const editedWords = normalize(edited);
    return !!editedWords && editedWords !== normalize(original);
}

type GuidanceMode = "choose" | "remember" | "review" | "suggest";
type Preference = Awaited<ReturnType<typeof getContactReplyPreference>>;

interface ConversationReplyGuidanceProps {
    initialMode: "choose" | "review";
    conversationId: string;
    contactId: string;
    onClose: () => void;
    onUseOnce: () => void;
    onSaved: (message: string) => void;
    onRestoreFocus: () => void;
}

export function ConversationReplyGuidance({
    initialMode, conversationId, contactId, onClose, onUseOnce, onSaved, onRestoreFocus,
}: ConversationReplyGuidanceProps) {
    const [mode, setMode] = useState<GuidanceMode>(initialMode);
    const [text, setText] = useState("");
    const [preference, setPreference] = useState<Preference | null>(null);
    const [readAttempt, setReadAttempt] = useState(0);
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const [confirmRemoval, setConfirmRemoval] = useState(false);
    const mountedRef = useRef(false);
    const savingRef = useRef(false);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const reloadRef = useRef<HTMLButtonElement>(null);
    const inputId = useId();
    const isContactMode = mode === "remember" || mode === "review";
    const isWritingMode = mode === "remember" || mode === "suggest";

    useLayoutEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    useEffect(() => {
        if (!isContactMode) return;
        let current = true;
        getContactReplyPreference(conversationId, contactId).then((value) => {
            if (current) setPreference(value);
        }).catch(() => {
            if (current) setError("Could not load the contact reply preference.");
        });
        return () => { current = false; };
    }, [isContactMode, readAttempt, conversationId, contactId]);

    useEffect(() => {
        if (isWritingMode) inputRef.current?.focus();
    }, [isWritingMode]);

    const reloadPreference = () => {
        setError("");
        setPreference(null);
        setReadAttempt((count) => count + 1);
    };

    const submit = async (remove = false) => {
        if (!mountedRef.current || savingRef.current) return;
        const guidance = remove ? "" : text.trim();
        if (!remove && (!guidance || guidance.length > GUIDANCE_LIMIT)) return;
        if (isContactMode && !preference) return;

        savingRef.current = true;
        setSaving(true);
        setError("");
        try {
            const result = mode === "suggest"
                ? await proposeReplyRule(conversationId, contactId, guidance)
                : await saveContactReplyPreference(conversationId, contactId, guidance, preference?.version ?? null);
            if (!mountedRef.current) return;
            if (result.success) {
                onSaved(mode === "suggest" ? "Team rule sent for admin review."
                    : remove ? "Contact reply preference removed." : "Contact reply preference saved.");
                return;
            }
            if (isContactMode) setPreference(null);
            setError(result.error);
        } catch {
            if (!mountedRef.current) return;
            if (isContactMode) setPreference(null);
            setError("Could not confirm the change. Check the current guidance before trying again.");
        } finally {
            savingRef.current = false;
            if (mountedRef.current) {
                setSaving(false);
                setConfirmRemoval(false);
            }
        }
    };

    const title = mode === "choose" ? "Reply guidance"
        : mode === "suggest" ? "Suggest a team rule" : "Contact reply preference";
    const description = mode === "choose" ? "Your edit applies to this reply only. Write separate guidance if you want to reuse it."
        : mode === "suggest" ? "An admin must approve this rule before it affects drafts for all contacts in this workspace. Leave out names and private details."
            : "Your team can use this preference for future drafts to this contact only.";

    return (
        <Dialog open onOpenChange={(open) => {
            if (!open && !savingRef.current) onClose();
        }}>
            <DialogContent
                className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-xl"
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    onRestoreFocus();
                }}
            >
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                {mode === "choose" ? (
                    <div className="flex flex-col items-stretch gap-2 sm:items-start">
                        <Button type="button" onClick={onUseOnce}>Use once</Button>
                        <Button type="button" variant="outline" onClick={() => setMode("remember")}>
                            Remember for this contact
                        </Button>
                        <Button type="button" variant="outline" onClick={() => setMode("suggest")}>
                            Suggest a team rule
                        </Button>
                    </div>
                ) : (
                    <>
                        {isContactMode && (
                            preference ? (
                                <p className="whitespace-pre-wrap break-words rounded-md bg-form-soft px-3 py-2 text-sm text-form-body">
                                    {preference.text || "No preference saved."}
                                </p>
                            ) : !error && <p role="status" className="text-sm text-form-muted">Loading preference…</p>
                        )}
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        {isContactMode && !preference && error && (
                            <Button ref={reloadRef} type="button" variant="outline" onClick={reloadPreference}>Reload preference</Button>
                        )}
                        {isWritingMode && (
                            <form className="grid gap-3" onSubmit={(event) => {
                                event.preventDefault();
                                void submit();
                            }}>
                                <div className="grid gap-1">
                                    <label className="text-sm font-medium" htmlFor={inputId}>
                                        {mode === "suggest" ? "Proposed rule" : "New preference"}
                                    </label>
                                    <Textarea
                                        ref={inputRef}
                                        id={inputId}
                                        value={text}
                                        onChange={(event) => setText(event.target.value)}
                                        maxLength={GUIDANCE_LIMIT}
                                        rows={3}
                                        readOnly={saving}
                                        aria-describedby={`${inputId}-limit`}
                                        placeholder={mode === "suggest" ? "Example: End support replies with the next step."
                                            : "Example: Use short paragraphs."}
                                    />
                                    <p id={`${inputId}-limit`} className="text-xs text-form-muted">Up to 400 characters. Only the guidance you enter here is saved.</p>
                                </div>
                                <Button type="submit" className="justify-self-start" disabled={
                                    saving || !text.trim() || text.length > GUIDANCE_LIMIT || (isContactMode && !preference)
                                }>
                                    {saving ? "Saving…" : mode === "suggest" ? "Submit for review" : "Save preference"}
                                </Button>
                            </form>
                        )}
                        {mode === "review" && !!preference?.text && (
                            <AlertDialog open={confirmRemoval} onOpenChange={(open) => {
                                if (!savingRef.current) setConfirmRemoval(open);
                            }}>
                                <AlertDialogTrigger asChild>
                                    <Button type="button" variant="outline" className="justify-self-start">
                                        Remove preference
                                    </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent
                                    className="w-[calc(100%-2rem)] rounded-xl"
                                    onCloseAutoFocus={(event) => {
                                        if (!reloadRef.current) return;
                                        event.preventDefault();
                                        reloadRef.current.focus();
                                    }}
                                >
                                    <AlertDialogHeader>
                                        <AlertDialogTitle>Remove contact reply preference?</AlertDialogTitle>
                                        <AlertDialogDescription>
                                            Future drafts for this contact will no longer use this preference.
                                        </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                        <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
                                        <AlertDialogAction disabled={saving} onClick={(event) => {
                                            event.preventDefault();
                                            void submit(true);
                                        }}>
                                            {saving ? "Removing…" : "Remove"}
                                        </AlertDialogAction>
                                    </AlertDialogFooter>
                                </AlertDialogContent>
                            </AlertDialog>
                        )}
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}
