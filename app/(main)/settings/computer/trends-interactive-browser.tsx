"use client";

import { useEffect, useRef, useState } from "react";
import { platformLabel } from "@/app/(main)/studio/_components/trends-presentation";
import { FormButton } from "@/components/form/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { TrendsPlatform } from "@/lib/studio/trends/contract";
import type { GrantView } from "@/lib/studio/trends/devices/policy";
import {
  BROWSER_KEYS, INTERACTIVE_VIEWPORTS, type BrowserInput, type InteractiveCommand, type InteractiveReply, type InteractiveViewportKind,
} from "@/lib/studio/trends/devices/cloud-browser/interactive-protocol";

const ENDPOINT = "/api/studio/trends/devices/cloud-browser/interactive";
const NETWORK = "The secure browser connection ended.";
const FRAME_MS = 450;
type Answer = InteractiveReply | { frame: Blob } | { error: string; reason?: string };

async function send(locationId: string, command: InteractiveCommand, signal?: AbortSignal): Promise<Answer> {
  try {
    const timeout = AbortSignal.timeout(command.action === "connect" ? 30_000 : 6000);
    const response = await fetch(ENDPOINT, {
      method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      keepalive: command.action === "stop",
      headers: { "Content-Type": "application/json", "X-Studio-Tenant": locationId },
      body: JSON.stringify(command),
    });
    if (response.ok && response.headers.get("Content-Type") === "image/jpeg") return { frame: await response.blob() };
    if (response.headers.get("Content-Type")?.includes("application/json")) return await response.json();
  } catch { /* The browser closes when this owner channel is lost. */ }
  return { error: NETWORK };
}

export function TrendsInteractiveBrowser({ grant, platform, locationId, tenantWord }: {
  grant: GrantView; platform: TrendsPlatform; locationId: string; tenantWord: string;
}) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><FormButton size="sm">Open cloud browser</FormButton></DialogTrigger>
    <DialogContent className="max-h-[94dvh] w-[calc(100%_-_1rem)] max-w-4xl overflow-y-auto p-4 sm:p-6">
      <DialogHeader className="pr-6">
        <DialogTitle>Cloud browser for {platformLabel(platform)}</DialogTitle>
        <DialogDescription>Use your Mac browser when available. This session uses {grant.device.label ?? "your selected device"} for all provider traffic.</DialogDescription>
      </DialogHeader>
      {open ? <OwnerDisplay grant={grant} platform={platform} locationId={locationId} tenantWord={tenantWord} close={() => setOpen(false)} /> : null}
    </DialogContent>
  </Dialog>;
}

function OwnerDisplay({ grant, platform, locationId, tenantWord, close }: {
  grant: GrantView; platform: TrendsPlatform; locationId: string; tenantWord: string; close(): void;
}) {
  const [consent, setConsent] = useState(false);
  const [prepared, setPrepared] = useState<{ handle: string; leaseId: string }>();
  const [active, setActive] = useState(false);
  const [viewport, setViewport] = useState<InteractiveViewportKind>("desktop");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState("");
  const [publicLink, setPublicLink] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const ownerHandle = useRef("");
  const channel = useRef<AbortController | null>(null);
  const actions = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  const capturing = useRef(false);
  const gesture = useRef<number | null>(null);
  const view = INTERACTIVE_VIEWPORTS[viewport];

  function stop() {
    const handle = ownerHandle.current;
    ownerHandle.current = "";
    channel.current?.abort();
    if (handle) void send(locationId, { action: "stop", handle });
  }

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    channel.current = controller;
    const end = () => {
      controller.abort();
      const handle = ownerHandle.current;
      ownerHandle.current = "";
      if (handle) void send(locationId, { action: "stop", handle });
    };
    window.addEventListener("pagehide", end);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", end);
      end();
    };
  }, [locationId]);

  function queue(task: () => Promise<void>) {
    if (waiting.current >= 24) return false;
    waiting.current += 1;
    actions.current = actions.current.then(task).catch(() => undefined).finally(() => { waiting.current -= 1; });
    return true;
  }

  useEffect(() => {
    if (!active || !prepared) return;
    let timer: ReturnType<typeof setTimeout>;
    let ended = false;
    const { handle } = prepared;
    function frame() {
      const queued = queue(async () => {
        if (ended || ownerHandle.current !== handle) return;
        const signal = channel.current?.signal;
        const result = await send(locationId, { action: "frame", handle }, signal);
        if (ended || signal?.aborted || ownerHandle.current !== handle) return;
        try {
          if (!("frame" in result)) throw new Error("error" in result ? result.error : NETWORK);
          const bitmap = await createImageBitmap(result.frame);
          try {
            const display = canvas.current;
            if (!ended && ownerHandle.current === handle && display) {
              display.getContext("2d")?.drawImage(bitmap, 0, 0, display.width, display.height);
            }
          }
          finally { bitmap.close(); }
          timer = setTimeout(frame, FRAME_MS);
        } catch (failure) {
          ownerHandle.current = "";
          channel.current?.abort();
          void send(locationId, { action: "stop", handle });
          setActive(false);
          setPrepared(undefined);
          setError(failure instanceof Error ? failure.message : NETWORK);
        }
      });
      // Keep polling when the input queue was full. This timer never runs after unmount.
      if (!queued) timer = setTimeout(frame, FRAME_MS);
    }
    function hidden() {
      if (!document.hidden) return;
      ownerHandle.current = "";
      channel.current?.abort();
      void send(locationId, { action: "stop", handle });
      setActive(false);
      setPrepared(undefined);
      setError("The browser closed when you left this tab.");
    }
    document.addEventListener("visibilitychange", hidden);
    closeButton.current?.focus();
    frame();
    return () => {
      ended = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [active, locationId, prepared]);

  async function prepare() {
    if (!consent || busy) return;
    setError("");
    setBusy(true);
    const controller = new AbortController();
    channel.current = controller;
    const result = await send(locationId, {
      action: "prepare", grantId: grant.id, expectedVersion: grant.version, platform, consent: true,
      viewport: window.matchMedia("(max-width: 640px)").matches ? "phone" : "desktop",
    });
    if (!mounted.current || controller.signal.aborted) {
      if ("state" in result && result.state === "prepared") void send(locationId, { action: "stop", handle: result.handle });
      return;
    }
    setBusy(false);
    if ("state" in result && result.state === "prepared") {
      ownerHandle.current = result.handle;
      setPrepared(result);
    } else setError("error" in result ? result.error : NETWORK);
  }

  async function connect() {
    if (!prepared || busy) return;
    setError("");
    setBusy(true);
    const result = await send(locationId, { action: "connect", handle: prepared.handle }, channel.current?.signal);
    if (!mounted.current || ownerHandle.current !== prepared.handle) return;
    setBusy(false);
    if ("state" in result && result.state === "active") {
      setViewport(result.viewport);
      setActive(true);
    } else {
      setError("error" in result ? result.error : NETWORK);
      // A Mac can attach to this pending lease after a failed route lookup. Other failures end the lease.
      if (grant.deviceKind !== "mac_companion" || !("error" in result) || result.reason !== "device_offline") {
        stop();
        setPrepared(undefined);
      }
    }
  }

  function run(action: "select" | "share" | BrowserInput) {
    const handle = ownerHandle.current;
    if (!handle) return;
    const queued = queue(async () => {
      if (ownerHandle.current !== handle) return;
      const task: InteractiveCommand = action === "select" ? { action, handle }
        : action === "share" ? { action, handle, publicLink: true } : { action: "input", input: action, handle };
      const result = await send(locationId, task, channel.current?.signal);
      if (ownerHandle.current !== handle) return;
      if ("error" in result) { setError(result.error); return; }
      setError("");
      if ("state" in result && result.state === "selected") setSelected(result.url);
      else if ("state" in result && result.state === "shared") setNotice("Link sent to Trends.");
      if (action !== "select") { setSelected(""); setPublicLink(false); }
    });
    if (!queued) {
      stop();
      setActive(false);
      setPrepared(undefined);
      setError("The browser closed because the input channel could not keep up.");
    }
  }

  return <div className="grid min-w-0 gap-3">
    {error ? <p role="alert" className="fm-body text-form-danger">{error.replace(/\bLocation\b/g, tenantWord)}</p> : null}
    {notice ? <p role="status" className="fm-body">{notice}</p> : null}
    {!prepared ? <>
      <p className="fm-body">Sign in to your connected account on the provider page. Close this session to erase its browser data.</p>
      <label className="fm-check">
        <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
        I authorize a temporary browser through this device for my connected account.
      </label>
      <div><FormButton variant="primary" loading={busy} disabled={!consent || busy} onClick={() => void prepare()}>Prepare session</FormButton></div>
    </> : !active ? <>
      {grant.deviceKind === "mac_companion" ? <>
        <p className="fm-body">Run this command on {grant.device.label ?? "your Mac"}. Then connect the browser.</p>
        <pre className="whitespace-pre-wrap break-all rounded bg-form-soft p-2 text-xs">npm run start:studio-companion -- trends-relay --lease {prepared.leaseId}</pre>
      </> : <p className="fm-body">Keep the selected Android relay connected.</p>}
      <div className="flex flex-wrap gap-2">
        <FormButton variant="primary" loading={busy} disabled={busy} onClick={() => void connect()}>Connect secure browser</FormButton>
        <FormButton onClick={close}>Cancel session</FormButton>
      </div>
    </> : <>
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="fm-meta">Private browser active</p>
        <FormButton ref={closeButton} size="sm" onClick={close}>End session</FormButton>
        <FormButton size="sm" onClick={() => run("select")}>Select current public link</FormButton>
      </div>
      {selected ? <div className="grid gap-2 rounded border p-3">
        <p className="fm-body break-all">{selected}</p>
        <label className="fm-check"><input type="checkbox" checked={publicLink} onChange={event => setPublicLink(event.target.checked)} />
          I confirm this is a public link for this {tenantWord}.
        </label>
        <div><FormButton variant="primary" disabled={!publicLink} onClick={() => run("share")}>Send link to Trends</FormButton></div>
      </div> : null}
      <p id="trends-owner-keys" className="fm-meta">Press Enter to control the browser. Press F6 to return to Studio controls.</p>
      <canvas ref={canvas} tabIndex={0} role="application" aria-label="Private provider browser" aria-describedby="trends-owner-keys"
        className="w-full min-w-0 touch-none rounded border bg-black focus-visible:outline focus-visible:outline-2"
        width={view.width} height={view.height}
        onBlur={() => { capturing.current = false; }}
        onPointerDown={event => { gesture.current = event.clientY; }}
        onPointerCancel={() => { gesture.current = null; }}
        onPointerUp={event => {
          const start = gesture.current;
          gesture.current = null;
          if (start === null) return;
          const scroll = start - event.clientY;
          if (Math.abs(scroll) > 12) { run({ type: "scroll", delta: Math.round(Math.max(-900, Math.min(900, scroll * 3))) }); return; }
          const target = event.currentTarget;
          target.focus();
          capturing.current = true;
          const rect = target.getBoundingClientRect();
          const x = Math.floor((event.clientX - rect.x) * view.width / rect.width);
          const y = Math.floor((event.clientY - rect.y) * view.height / rect.height);
          if (x >= 0 && x < view.width && y >= 0 && y < view.height) run({ type: "click", x, y });
        }}
        onWheel={event => run({ type: "scroll", delta: Math.round(Math.max(-900, Math.min(900, event.deltaY))) })}
        onKeyDown={event => {
          if (event.key === "Escape") return;
          if (event.key === "F6") { event.preventDefault(); closeButton.current?.focus(); return; }
          if (!capturing.current) {
            if (event.key === "Enter") { event.preventDefault(); capturing.current = true; }
            return;
          }
          if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
          if (BROWSER_KEYS.includes(event.key as typeof BROWSER_KEYS[number])) {
            event.preventDefault();
            run({ type: "key", key: event.key as typeof BROWSER_KEYS[number], shift: event.shiftKey });
          } else if (/^[^\p{C}\p{Zl}\p{Zp}]$/u.test(event.key)) {
            event.preventDefault();
            run({ type: "character", value: event.key });
          }
        }} />
      <TouchKeys input={run} />
    </>}
  </div>;
}

function TouchKeys({ input }: { input(value: BrowserInput): void }) {
  const [upper, setUpper] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const characters = symbols ? "1234567890@.-_!#$%&*+/?=:;,'\"()[]{}<>^~`|\\"
    : upper ? "QWERTYUIOPASDFGHJKLZXCVBNM" : "qwertyuiopasdfghjklzxcvbnm";
  return <details>
    <summary className="fm-link cursor-pointer">On-screen keyboard</summary>
    <div className="mt-2 flex flex-wrap gap-1">
      {[...characters].map(value => <FormButton key={value} size="sm" onClick={() => input({ type: "character", value })}>{value}</FormButton>)}
    </div>
    <div className="mt-2 flex flex-wrap gap-1">
      <FormButton size="sm" onClick={() => setUpper(!upper)} aria-pressed={upper}>Uppercase</FormButton>
      <FormButton size="sm" onClick={() => setSymbols(!symbols)} aria-pressed={symbols}>Symbols</FormButton>
      <FormButton size="sm" onClick={() => input({ type: "character", value: " " })}>Space</FormButton>
      {(["Backspace", "Tab", "Enter"] as const).map(key => <FormButton key={key} size="sm" onClick={() => input({ type: "key", key })}>{key}</FormButton>)}
    </div>
  </details>;
}
