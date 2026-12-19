"use client";
import { useRef, useState, type ReactNode } from "react";
import { FormButton, FormDialog } from "@/components/form";
import { btn } from "./ui";

/**
 * A Build button that asks first when `ask` is set. The dialog names what will happen. With `ask` unset it runs at once.
 * It is the app's confirm dialog.
 */
export function ConfirmButton({ label, ask, title, description, confirmLabel, disabled, className = btn, onConfirm }: {
  label: ReactNode; ask: boolean; title: string; description: ReactNode; confirmLabel: string; disabled?: boolean; className?: string; onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dismissedTrigger = useRef<HTMLButtonElement | null>(null);

  function changeOpen(next: boolean) {
    dismissedTrigger.current = next ? null : triggerRef.current;
    setOpen(next);
  }

  function restoreFocus(event: Event) {
    event.preventDefault();
    const trigger = dismissedTrigger.current;
    dismissedTrigger.current = null;
    // Radix calls this after teardown. Keep any focus established in the meantime.
    if (trigger && trigger === triggerRef.current && trigger.isConnected && !trigger.matches(":disabled")
      && !trigger.closest("[inert], [aria-hidden='true']") && trigger.ownerDocument.activeElement === trigger.ownerDocument.body) {
      trigger.focus();
    }
  }

  return <>
    <button ref={triggerRef} type="button" className={className} disabled={disabled} onClick={() => {
      if (ask) changeOpen(true);
      else onConfirm();
    }}>{label}</button>
    {ask && <FormDialog open={open} onOpenChange={changeOpen}
      onCloseAutoFocus={restoreFocus} title={title} description={description}
      actions={<><FormButton variant="ghost" onClick={() => changeOpen(false)}>Cancel</FormButton>
        <FormButton variant="primary" onClick={() => { setOpen(false); onConfirm(); }}>{confirmLabel}</FormButton></>} />}
  </>;
}
