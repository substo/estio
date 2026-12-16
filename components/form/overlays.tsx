"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Dialog, DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { FormButton } from "./button";
import { useFormScopeClass } from "./scope";

/**
 * Form dialog on the app's Radix Dialog: visible title, description, close control, focus trap, Escape, focus return.
 * It portals to <body>, so it re-applies the surrounding FormScope's theme and motion classes. A bottom sheet on phones.
 */
export function FormDialog({ open, onOpenChange, title, description, children, actions, trigger, initialFocus, onCloseAutoFocus, wide }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: ReactNode; children?: ReactNode; actions?: ReactNode;
  trigger?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus goes on close, when the opener is not a Radix trigger. Call `event.preventDefault()` first. */
  onCloseAutoFocus?: (event: Event) => void;
  /** A wider dialog (42rem) for dialogs with several sections. */
  wide?: boolean;
}) {
  const scope = useFormScopeClass();
  return <Dialog open={open} onOpenChange={onOpenChange}>
    {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
    <DialogPortal>
      <div className={scope} style={{ background: "transparent" }}>
        <DialogOverlay className="fm-dialog-overlay bg-[var(--form-scrim)]" />
        <DialogPrimitive.Content className={cn("fm-dialog", wide && "fm-dialog--wide")} onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={initialFocus ? (e => { e.preventDefault(); initialFocus.current?.focus(); }) : undefined}>
          <div className="fm-dialog-head">
            <div style={{ display: "grid", gap: "0.35rem" }}>
              <DialogTitle className="fm-h2">{title}</DialogTitle>
              {description ? <DialogDescription className="fm-meta">{description}</DialogDescription> : <DialogDescription className="fm-sr">{title}</DialogDescription>}
            </div>
            <DialogClose asChild><FormButton variant="secondary" size="icon-sm" aria-label="Close" icon={<X aria-hidden="true" />} /></DialogClose>
          </div>
          {children}
          {actions && <div className="fm-dialog-actions">{actions}</div>}
        </DialogPrimitive.Content>
      </div>
    </DialogPortal>
  </Dialog>;
}

export type FormToastMessage = { id: number; text: string; action?: { label: string; onClick: () => void } };

/** A short-lived message with an optional single action (Undo). Holds 5 s, longer while hovered or focused. */
export function useFormToast(duration = 5000) {
  const [toast, setToast] = useState<FormToastMessage | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dismiss = useCallback(() => { clearTimeout(timer.current); setToast(null); }, []);
  const show = useCallback((text: string, action?: FormToastMessage["action"]) => {
    clearTimeout(timer.current);
    setToast({ id: Date.now(), text, action });
    timer.current = setTimeout(() => setToast(null), duration);
  }, [duration]);
  const hold = useCallback(() => clearTimeout(timer.current), []);
  const release = useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(() => setToast(null), duration); }, [duration]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { toast, show, dismiss, hold, release };
}

/** The toast region: always mounted (a polite live region), bottom centre; `inline` places it in the flow (specimens). */
export function FormToastRegion({ toast, onDismiss, onHold, onRelease, inline }: {
  toast: FormToastMessage | null; onDismiss: () => void; onHold?: () => void; onRelease?: () => void; inline?: boolean;
}) {
  return <div className={cn("fm-toast-region", inline && "fm-toast-region--inline")} role="status" aria-live="polite">
    {toast && <div key={toast.id} className="fm-toast" onMouseEnter={onHold} onMouseLeave={onRelease} onFocus={onHold} onBlur={onRelease}>
      <span>{toast.text}</span>
      {toast.action && <button type="button" onClick={() => { toast.action!.onClick(); onDismiss(); }}>{toast.action.label}</button>}
    </div>}
  </div>;
}
