"use client";
import { SignOutButton } from "@clerk/nextjs";
import { useActionState, useEffect, useRef, useState } from "react";
import { appName, goals, receipt, type Outcome, type Purpose } from "@/lib/access/application";
import type { Realm } from "@/lib/access/store";
import { requestAccess } from "./request";

export function LeaveAccount() {
  return (
    <SignOutButton redirectUrl="/sign-in">
      <button className="fm-btn">Sign out</button>
    </SignOutButton>
  );
}

const guidance: Record<Outcome["state"], string> = {
  pending:
    "Your request is pending review. We’ll email you after review. You don’t need to apply again.",
  waitlisted: "You’re on the waiting list. We’ll email you when a place opens.",
  active: "Your account is active. Sign in with this email address.",
  suspended: "Access is suspended. Contact support for help.",
  declined: "We can’t offer access at this time. Contact support if you have a question.",
  revoked: "Access has been withdrawn. Contact support for help.",
  blocked: "Contact support for help.",
  invited:
    "You have an invitation. Use the link in your email, or sign in if you already have an account. If another account is open, sign out first.",
  expired: "Your invitation has expired. Contact support to request a new invitation.",
  question: "We need more information to review your request.",
  queued:
    "Your invitation email is queued. Check your inbox and spam folder. If it doesn’t arrive, contact support.",
  missing:
    "We couldn’t find a request for this email in this app. Check the email address or return to sign up.",
  unavailable: "This invitation or request is no longer available. Contact support for help.",
  changed: "The request changed or your verification expired. Check your request again.",
};

export function RequestForm({
  realm,
  purpose,
  referral = "",
}: {
  realm: Realm;
  purpose: Purpose;
  referral?: string;
}) {
  const [step, setStep] = useState<"details" | "code" | "verified" | "done">("details");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [consent, setConsent] = useState(false);
  const [answer, setAnswer] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [, formAction, busy] = useActionState(async (_: null, data: FormData) => {
    await submit(data);
    return null;
  }, null);
  const [result, setResult] = useState<Outcome>();
  const [remaining, setRemaining] = useState(0);
  const [sentAt, setSentAt] = useState(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const applying = purpose === "apply";
  useEffect(() => {
    if (!sentAt || step !== "code") return;
    const interval = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((sentAt + 60000 - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [sentAt, step]);
  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
    else if (step === "verified" || step === "done")
      (answerRef.current ?? messageRef.current)?.focus();
    else if (sentAt) emailRef.current?.focus();
  }, [step, result, sentAt]);

  async function submit(data: FormData) {
    setError("");
    data.set("purpose", purpose);
    data.set("email", email);
    if (applying) {
      data.set("name", name);
      data.set("goal", goal);
      data.set("ref", referral);
      if (consent) data.set("consent", "yes");
    }
    if (data.has("resendCode")) data.delete("code");
    else if (step === "code" && !code.trim()) {
      setError("Enter the code from your email.");
      return;
    }
    if (result?.proof) {
      data.set("proof", result.proof);
      data.set("action", purpose === "reply" ? "answer" : "resend");
    }
    try {
      const response = await requestAccess("", data);
      if (response === "sent") {
        setCode("");
        setRemaining(60);
        setSentAt(Date.now());
        setStep("code");
      } else if (response === "done") {
        setResult(undefined);
        setCode("");
        setStep("done");
      } else if (typeof response === "object") {
        setResult(response);
        setCode("");
        setStep("verified");
      } else setError(response);
    } catch {
      setError("We couldn’t confirm that step. Try again or check your request.");
    }
  }
  function changeEmail() {
    setCode("");
    setError("");
    setStep("details");
    setResult(undefined);
  }
  const answering = Boolean(result?.question && result.proof);
  const resending = Boolean(result?.state === "invited" && result.proof);
  const primary =
    step === "details"
      ? "Send verification code"
      : step === "code"
        ? applying
          ? "Submit request"
          : purpose === "reply"
            ? "View question"
            : "Check request"
        : answering
          ? "Send reply"
          : "Resend invitation";
  return (
    <form className="grid min-w-0 gap-4" action={formAction} aria-busy={busy}>
      <input hidden name="fax" tabIndex={-1} autoComplete="off" />
      {step === "details" && (
        <>
          <p className="fm-body">
            {applying
              ? "Verify your email to send your request for review. We’ll ask for business details later."
              : purpose === "status"
                ? "Verify the email you used to apply. Checking your request won’t change it or send an invitation."
                : "Verify the email you used to apply. Then you can read the question and send your answer."}
          </p>
          {applying && (
            <label className="fm-label">
              Full name
              <input
                className="fm-field"
                autoComplete="name"
                name="name"
                required
                maxLength={150}
                readOnly={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <label className="fm-label">
            Email address
            <input
              ref={emailRef}
              className="fm-field"
              type="email"
              autoComplete="email"
              name="email"
              required
              maxLength={254}
              readOnly={busy}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {applying && (
            <>
              <label className="fm-label">
                What would you like to do first? (optional)
                <select
                  className="fm-field"
                  name="goal"
                  value={goal}
                  disabled={busy}
                  onChange={(e) => setGoal(e.target.value)}
                >
                  <option value="">Choose later</option>
                  {Object.entries(goals[realm]).map(([key, title]) => (
                    <option key={key} value={key}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  disabled={busy}
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                Email me {appName[realm]} product news and offers (optional). I can unsubscribe
                at any time.
              </label>
            </>
          )}
        </>
      )}
      {step === "code" && (
        <>
          <div id="code-help" className="grid gap-1">
            <p role="status">
              Check <strong>{email}</strong> for your verification code.
            </p>
            <p className="fm-meta">
              Use the newest code for this step within 15 minutes. Check your spam folder if
              the email is late.
            </p>
          </div>
          <label className="fm-label">
            Verification code
            <input
              className="fm-field font-mono"
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby="code-help"
              required
              maxLength={48}
              ref={codeRef}
              name="code"
              value={code}
              readOnly={busy}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        </>
      )}
      {step === "done" && (
        <div role="status" tabIndex={-1} ref={messageRef}>
          {applying
            ? receipt(realm)
            : "We received your reply. Your request is back in review."}
        </div>
      )}
      {step === "verified" && result && (
        <>
          <div tabIndex={-1} ref={messageRef} role="status" className="grid gap-2">
            <p className="fm-meta">{email}</p>
            {purpose === "reply" && !answering && <p>There’s no open question to answer.</p>}
            <p>{guidance[result.state]}</p>
            {result.team && (
              <p>
                {result.team.name} ·{" "}
                {result.team.role === "ADMIN" ? "Administrator" : "Member"}
              </p>
            )}
            {result.state === "question" && !answering && (
              <a className="fm-link" href="/sign-up/reply">
                Reply to the question
              </a>
            )}
            {result.state === "changed" && (
              <a className="fm-link" href="/sign-up/status">
                Check your request
              </a>
            )}
          </div>
          {answering && (
            <>
              <p id="question" className="whitespace-pre-wrap">
                {result.question}
              </p>
              <label className="fm-label">
                Your answer
                <textarea
                  ref={answerRef}
                  className="fm-field"
                  name="answer"
                  aria-describedby="question"
                  value={answer}
                  readOnly={busy}
                  onChange={(e) => setAnswer(e.target.value)}
                  required
                  maxLength={1000}
                />
              </label>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium">
          {error}
        </p>
      )}
      {(step === "details" || step === "code" || answering || resending) && (
        <button className="fm-btn fm-btn--primary" disabled={busy}>
          {busy ? "Please wait…" : primary}
        </button>
      )}
      {step === "code" && (
        <div className="flex flex-wrap justify-between gap-2">
          <button
            type="button"
            className="fm-btn fm-btn--link"
            disabled={busy}
            onClick={changeEmail}
          >
            Change email
          </button>
          <button
            className="fm-btn fm-btn--link"
            name="resendCode"
            value="yes"
            formNoValidate
            disabled={busy || remaining > 0}
          >
            Resend code{remaining > 0 ? ` (${remaining}s)` : ""}
          </button>
        </div>
      )}
    </form>
  );
}
