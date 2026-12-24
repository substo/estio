"use client";
import { SignOutButton } from "@clerk/nextjs";
export function LeaveAccount() {
  return (
    <SignOutButton redirectUrl="/sign-in">
      <button className="fm-btn">Sign out</button>
    </SignOutButton>
  );
}
import { useActionState, useState } from "react";
import { requestAccess } from "./request";
export function RequestForm() {
  const [result, action, busy] = useActionState(requestAccess, "");
  const [values, set] = useState<Record<string, string>>({});
  if (result === "done")
    return (
      <p role="status">
        We received your request. We will email you after review.
      </p>
    );
  return (
    <form action={action} className="grid gap-3">
      <input hidden name="fax" tabIndex={-1} autoComplete="off" />
      {Object.entries({
        email: "Email address",
        name: "Full name",
        business: "Business",
        website: "Website",
        country: "Country",
        referral: "How did you find us?",
        purpose: "What do you plan to do? Or enter your reply here.",
        code: "Email verification code",
      }).map(([key, title]) => (
        <label key={key} className="grid gap-1 text-sm">
          {title}
          {["name", "email"].includes(key) ? " *" : ""}
          <input
            className="rounded-md border bg-transparent p-2"
            name={key}
            type={key === "email" ? "email" : "text"}
            required={["email", "name"].includes(key)}
            maxLength={500}
            value={values[key] || ""}
            onChange={(e) => set({ ...values, [key]: e.target.value })}
          />
        </label>
      ))}
      <p role="status" className="fm-meta">
        {result === "sent"
          ? "Check your email. Enter the code within 15 minutes."
          : result || "Leave the code blank to receive one by email."}
      </p>
      <button className="fm-btn fm-btn--primary" disabled={busy}>
        {busy
          ? "Please wait…"
          : values.code
            ? "Submit request"
            : "Send verification code"}
      </button>
    </form>
  );
}
