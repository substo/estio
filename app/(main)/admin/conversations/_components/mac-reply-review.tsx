"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useCrmRealm } from "../../_components/crm-realm";
import { getMacReplyOffer, readMacReply, startMacReply } from "../mac-reply-actions";
import type { MacTarget } from "@/lib/studio/mac-reply-policy";
import type { StarterRequest } from "../starter-actions";

type Offer = NonNullable<Awaited<ReturnType<typeof getMacReplyOffer>>>;
type Status = Awaited<ReturnType<typeof readMacReply>>;
type Receipt = { requestId: string; expiresAt: number; cancelling?: boolean };
const lifetime = 240_000;
const uncertain: Status = { status: "unknown" };

// The tab can recover a lost response. No message, prompt, reply or authorization token goes into storage.
function restore(key: string) {
  const saved = sessionStorage.getItem(key);
  if (!saved) return;
  const receipt: Receipt = JSON.parse(saved);
  const remaining = receipt.expiresAt - Date.now();
  if (/^[a-f0-9-]{36}$/i.test(receipt.requestId) && remaining > 0 && remaining <= lifetime) return receipt;
  sessionStorage.removeItem(key);
}

export function MacReplyReview({ target }: { target: StarterRequest }) {
  const { userId, sessionId, actor } = useAuth();
  const realm = useCrmRealm();
  if (!sessionId || actor || userId !== target.accountId || !target.latestMessageId || target.enquiry !== undefined)
    return null;
  const scope =
    "mac-reply:" +
    JSON.stringify([
      realm,
      sessionId,
      userId,
      target.locationId,
      target.conversationId,
      target.contactId,
      target.latestMessageId,
      target.channel,
    ]);
  return <Review key={scope} scope={scope} target={{ ...target, latestMessageId: target.latestMessageId }} />;
}

function Review({ scope, target }: { scope: string; target: MacTarget }) {
  // The keyed parent remounts on any target change. Ignore equivalent parent rerenders during a request.
  const [source] = useState(target);
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [offer, setOffer] = useState<Offer>();
  const [consent, setConsent] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [result, setResult] = useState<Status>();
  const [notice, setNotice] = useState("");
  const [copying, setCopying] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const operation = useRef(0);
  const poll = useRef<number | undefined>(undefined);

  function invalidate() {
    operation.current++;
    window.clearTimeout(poll.current);
  }

  useLayoutEffect(() => {
    function hide() {
      if (document.hidden) {
        invalidate();
        setOpen(false);
        setResult(undefined);
        setOffer(undefined);
      }
    }
    document.addEventListener("visibilitychange", hide);
    return () => {
      invalidate();
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);

  useEffect(() => {
    let current = true;
    try {
      if (restore(scope)) setAvailable(true);
      else
        void getMacReplyOffer(source)
          .then((value) => {
            if (current) setAvailable(!!value);
          })
          .catch(() => {});
    } catch {
      /* Without a recoverable receipt, leave the regular reply tools available. */
    }
    return () => {
      current = false;
    };
  }, [scope, source]);

  useEffect(() => {
    if (!open || !receipt) return;
    const timer = window.setTimeout(
      () => {
        invalidate();
        setResult(undefined);
        setNotice("This request expired. Check your subscription usage before starting again.");
      },
      Math.max(0, receipt.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [open, receipt]);

  async function check(job: Receipt, pending?: Promise<Status>) {
    invalidate();
    const id = operation.current;
    const next = await (pending ?? readMacReply(source, job.requestId)).catch(() => uncertain);
    if (id !== operation.current || job.expiresAt <= Date.now()) return;
    if (next.status === "failed" || next.status === "cancelled" || (job.cancelling && next.status === "completed")) {
      try {
        if (restore(scope)?.requestId === job.requestId) sessionStorage.removeItem(scope);
      } catch {
        /* A terminal receipt is safe to check again. */
      }
      setReceipt(undefined);
    }
    if (job.cancelling && next.status === "completed") {
      setResult({ status: "cancelled" });
      setNotice("The draft finished before cancellation. We discarded it.");
      return;
    }
    setResult(next);
    if (next.status === "queued" || next.status === "running" || next.status === "unknown") {
      poll.current = window.setTimeout(() => void check(job), next.status === "unknown" ? 5000 : 2000);
    }
  }

  async function toggle(value: boolean) {
    invalidate();
    setOpen(value);
    setOffer(undefined);
    setConsent(false);
    setResult(undefined);
    setCopying(false);
    setNotice("");
    setReceipt(undefined);
    if (!value) return;
    const id = operation.current;
    try {
      const saved = restore(scope);
      if (saved) {
        setReceipt(saved);
        void check(saved);
        return;
      }
      const current = await getMacReplyOffer(source);
      if (id !== operation.current) return;
      if (current) {
        setOffer(current);
        return;
      }
    } catch {
      if (id !== operation.current) return;
    }
    setNotice("Mac drafting is unavailable. Reopen this chat or use Reply starter.");
  }

  function start() {
    if (!consent || !offer || receipt) return;
    try {
      const job = { requestId: offer.requestId, expiresAt: Date.now() + lifetime };
      if (restore(scope)) return;
      sessionStorage.setItem(scope, JSON.stringify(job));
      setReceipt(job);
      setOffer(undefined);
      setNotice("");
      void check(job, startMacReply(source, { requestId: job.requestId, consent: true, token: offer.token }));
    } catch {
      setNotice("Allow storage in this tab so you can recover your request.");
    }
  }

  function cancel(job: Receipt) {
    const next = { ...job, cancelling: true };
    try {
      sessionStorage.setItem(scope, JSON.stringify(next));
    } catch {
      /* Still attempt cancellation. */
    }
    setReceipt(next);
    setResult(undefined);
    void check(next, readMacReply(source, next.requestId, true));
  }

  async function copy(job: Receipt, reply: string) {
    if (copying || job.cancelling || Date.now() >= job.expiresAt) return;
    const id = ++operation.current;
    setCopying(true);
    setNotice("");
    const fresh = await readMacReply(source, job.requestId).catch(() => uncertain);
    if (operation.current !== id || Date.now() >= job.expiresAt) return;
    if (fresh.status !== "completed" || fresh.reply !== reply) {
      setResult(undefined);
      setNotice("We could not verify this draft. Reopen it to check before copying.");
    } else {
      try {
        await navigator.clipboard.writeText(reply);
        if (operation.current === id) setNotice("Copied. Nothing was sent.");
      } catch {
        if (operation.current === id) setNotice("Could not copy. Check clipboard access and try again.");
      }
    }
    if (operation.current === id) setCopying(false);
  }

  if (!available) return null;
  return (
    <Dialog open={open} onOpenChange={toggle}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          Draft on Mac
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[85dvh] grid-cols-1 overflow-y-auto text-sm [overflow-wrap:anywhere]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus();
        }}
      >
        <DialogTitle ref={title} tabIndex={-1} className="pr-6">
          Draft on Mac
        </DialogTitle>
        <DialogDescription>Review a draft here. Nothing is sent to the customer or added to the chat.</DialogDescription>
        {notice && <p role="status">{notice}</p>}
        {offer ? (
          <>
            <p>
              <strong>{offer.device}</strong> · {offer.provider}
            </p>
            <dl className="space-y-2 whitespace-pre-wrap rounded-md bg-muted p-3">
              <div>
                <dt className="font-medium">Customer message</dt>
                <dd>{offer.message}</dd>
              </div>
              <div>
                <dt className="font-medium">Writing style</dt>
                <dd>{offer.style || "No custom style"}</dd>
              </div>
              <div>
                <dt className="font-medium">Reply instructions</dt>
                <dd>{offer.procedure}</dd>
              </div>
            </dl>
            <p>
              Your Mac sends this text to your subscription provider. The provider may keep it under your subscription
              terms. The draft expires after four minutes. We keep the request ID and usage details.
            </p>
            <label className="flex items-start gap-2">
              <input
                className="mt-1"
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              I approve sharing this text for one draft.
            </label>
            <Button type="button" disabled={!consent} onClick={start}>
              Send to my Mac
            </Button>
          </>
        ) : receipt && result?.status === "completed" && result.reply ? (
          <>
            <p className="whitespace-pre-wrap rounded-md bg-muted p-3" tabIndex={0}>
              {result.reply}
            </p>
            <Button type="button" disabled={copying} onClick={() => void copy(receipt, result.reply!)}>
              {copying ? "Checking access…" : "Copy draft"}
            </Button>
          </>
        ) : !notice && (result?.status === "failed" || result?.status === "cancelled") ? (
          <p role="status">
            {result.status === "cancelled"
              ? "Request cancelled."
              : "This request is unavailable. Check your access and the latest message."}
          </p>
        ) : !notice && receipt ? (
          <>
            <p role="status">
              {result?.status === "unknown"
                ? "We lost confirmation. We’ll check this request again."
                : receipt.cancelling
                  ? "Checking cancellation…"
                  : result?.status === "running"
                    ? "Your Mac is drafting a reply."
                    : "Waiting for your Mac…"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void check(receipt)}>
                Check status
              </Button>
              <Button type="button" variant="outline" onClick={() => cancel(receipt)}>
                Cancel request
              </Button>
            </div>
            <p className="text-muted-foreground">
              Closing this window keeps the request open. Cancellation cannot recall text already shared.
            </p>
          </>
        ) : (
          !notice && <p role="status">Checking your Mac…</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
