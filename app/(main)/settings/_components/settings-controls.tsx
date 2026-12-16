"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { FormButton, type FormButtonVariant } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";

/** Submit button for a settings form. Shows a working state while the action runs. */
export function SaveButton({ label = "Save changes", pendingLabel = "Saving…", variant = "primary" }: { label?: string; pendingLabel?: string; variant?: FormButtonVariant }) {
  const { pending } = useFormStatus();
  return <FormButton type="submit" variant={variant} loading={pending}>{pending ? pendingLabel : label}</FormButton>;
}

/** Save feedback that stays next to the button: a failure reads as an alert, a success as a status. */
export function SaveNote({ error, saved, savedText = "Saved." }: { error?: string | null; saved?: boolean; savedText?: string }) {
  if (error) return <p role="alert" className="fm-set-status fm-set-status--error">{error}</p>;
  if (saved) return <p role="status" className="fm-set-status">{savedText}</p>;
  return <p role="status" className="fm-sr" />;
}

/**
 * A button that asks first. The dialog names the consequence, then submits the form it holds.
 * It stays open while the action runs and closes when it finishes. Pass `pending` from `useActionState`.
 */
export function ConfirmFormAction({ action, pending, triggerLabel, title, description, confirmLabel, triggerVariant = "ghost", confirmVariant = "danger", size = "sm", children }: {
  action: (formData: FormData) => void;
  pending: boolean;
  triggerLabel: string;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  triggerVariant?: FormButtonVariant;
  confirmVariant?: FormButtonVariant;
  size?: "md" | "sm";
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const formId = useId();
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) setOpen(false);
    wasPending.current = pending;
  }, [pending]);
  return <>
    <FormButton variant={triggerVariant} size={size} onClick={() => setOpen(true)}>{triggerLabel}</FormButton>
    <FormDialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }} title={title} description={description}
      actions={<>
        <FormButton variant="secondary" disabled={pending} onClick={() => setOpen(false)}>Cancel</FormButton>
        <FormButton type="submit" form={formId} variant={confirmVariant} loading={pending}>{confirmLabel}</FormButton>
      </>}>
      <form id={formId} action={action}>{children}</form>
    </FormDialog>
  </>;
}
