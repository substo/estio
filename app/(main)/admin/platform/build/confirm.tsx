"use client";
import { useState, type ReactNode } from "react";
import { FormButton, FormDialog } from "@/components/form";
import { btn } from "./ui";

/**
 * A Build button that asks first when `ask` is set. The dialog names what will happen. With `ask` unset it runs at once.
 * It replaces `window.confirm`, which the app does not use.
 */
export function ConfirmButton({ label, ask, title, description, confirmLabel, disabled, className = btn, onConfirm }: {
  label: ReactNode; ask: boolean; title: string; description: ReactNode; confirmLabel: string; disabled?: boolean; className?: string; onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={className} disabled={disabled} onClick={() => ask ? setOpen(true) : onConfirm()}>{label}</button>
    {ask && <FormDialog open={open} onOpenChange={setOpen} title={title} description={description}
      actions={<><FormButton variant="ghost" onClick={() => setOpen(false)}>Cancel</FormButton>
        <FormButton variant="primary" onClick={() => { setOpen(false); onConfirm(); }}>{confirmLabel}</FormButton></>} />}
  </>;
}
