"use client";
import { useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
  AlertDialogFooter,
} from "@/components/ui/alert-dialog";
export function Confirm({
  kind,
  label,
  target,
}: {
  kind: string;
  label: string;
  target: string;
}) {
  const submit = useRef<HTMLButtonElement>(null);
  const [summary, set] = useState("");
  const [notify, setNotify] = useState(false);
  const optionalEmail = kind === "suspended" || kind === "revoked";
  function preview() {
    const form = submit.current?.form;
    if (!form) return;
    const data = new FormData(form);
    if (kind === "invite") {
      const app = data.get("realm") === "substo" ? "Substo" : "Estio";
      set(form.checkValidity()
        ? `Invite ${data.get("email")} to create a new business on ${app}?`
        : "Enter a valid email address first.");
      return;
    }
    const count = data.getAll("entry").length;
    const missing =
      (kind === "question" || kind === "note") &&
      !String(data.get("body") || "").trim();
    set(
      missing
        ? "Enter a message first."
        : target === "selection"
          ? count
            ? "Invite " + count + " selected applicants?"
            : "Select at least one request."
          : kind === "pending"
            ? "Move " +
              target +
              " to pending review? Access will stay off until approval. No email will go to this person."
            : label + " · " + target + "?",
    );
  }
  return (
    <>
      {/* A disabled default submitter prevents Enter in a field from bypassing the dialog. */}
      <button disabled hidden ref={submit} type="submit" name="decision" value={kind} />
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <button type="button" className="fm-btn" onClick={preview}>
            {label}
          </button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>{label}</AlertDialogTitle>
          <AlertDialogDescription>{summary}</AlertDialogDescription>
          {optionalEmail && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={notify}
                onChange={(e) => setNotify(e.target.checked)}
              />
              Email the account holder
            </label>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            {summary.endsWith("?") && (
              <AlertDialogAction
                onClick={() => {
                  const form = submit.current?.form;
                  if (!form) return;
                  const flag = form.querySelector<HTMLInputElement>(
                    'input[name="notify"]',
                  );
                  if (flag) flag.disabled = !(optionalEmail && notify);
                  const button = submit.current;
                  if (!button) return;
                  button.disabled = false;
                  try {
                    form.requestSubmit(button);
                  } finally {
                    button.disabled = true;
                  }
                }}
              >
                Confirm
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
