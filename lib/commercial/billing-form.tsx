"use client";
import { useState, useTransition, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export function BillingForm({
  saveAction,
  fields,
  label,
  confirmation,
  children,
}: {
  saveAction: (data: FormData) => Promise<string | null>;
  fields: Record<string, string | number>;
  label: string;
  confirmation?: string;
  children?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function submit(form?: HTMLFormElement) {
    if (pending) return;
    const data = new FormData(form);
    for (const [key, value] of Object.entries(fields))
      data.set(key, String(value));
    setError(null);
    start(async () => {
      try {
        const result = await saveAction(data);
        setError(result);
        if (!result) form?.reset();
      } catch {
        setError("Could not confirm the change. Refresh before trying again.");
      }
    });
  }
  const button = (
    <button
      type={confirmation ? "button" : "submit"}
      className="fm-btn"
      disabled={pending}
    >
      {pending ? "Saving…" : label}
    </button>
  );
  return (
    <div className="min-w-0 space-y-2">
      {confirmation ? (
        <AlertDialog>
          <AlertDialogTrigger asChild>{button}</AlertDialogTrigger>
          <AlertDialogContent className="max-h-[90dvh] overflow-y-auto break-words">
            <AlertDialogTitle>{label}</AlertDialogTitle>
            <AlertDialogDescription>{confirmation}</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>Go back</AlertDialogCancel>
              <AlertDialogAction disabled={pending} onClick={() => submit()}>
                {label}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : (
        <form
          className="grid gap-3 justify-items-start"
          onSubmit={(event) => {
            event.preventDefault();
            submit(event.currentTarget);
          }}
        >
          {children}
          {button}
        </form>
      )}
      {error && (
        <p className="fm-meta max-w-xs" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
