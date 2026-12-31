"use client";

import { useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import type { BrowseChats, ChangeRequest, ChatSnapshot } from "@/lib/build/owner-chat-api";

type Row = ChatSnapshot["threads"][number];
type Anchor = BrowseChats["before"];
type Read = (input: BrowseChats, signal: AbortSignal) => Promise<ChatSnapshot>;

function precedes(a: NonNullable<Anchor>, b: Row) {
  return a.updated > b.updated || (a.updated === b.updated && a.id < b.id);
}

function checkPage(data: ChatSnapshot, input: BrowseChats) {
  const { page, threads } = data;
  if (
    !page ||
    data.thread ||
    page.request.kind !== input.kind ||
    page.request.app !== input.app ||
    page.request.product?.id !== input.product?.id ||
    page.request.product?.revision !== input.product?.revision ||
    page.request.before?.id !== input.before?.id ||
    page.request.before?.updated !== input.before?.updated ||
    (page.more && threads.length !== 50) ||
    new Set(threads.map((t) => t.id)).size !== threads.length
  )
    throw Error("Unexpected chat page");
  let previous = input.before;
  for (const row of threads) {
    if (
      (input.app && row.app !== input.app) ||
      (previous && !precedes(previous, row)) ||
      (input.kind === "settlement" ? !row.t3Status || row.task?.state !== "done" :
        input.kind !== "chats" && (!row.task || row.task.state === "done"))
    )
      throw Error("Unexpected chat summary");
    previous = row;
  }
}

// A short snapshot already contains the complete list. When full, fetch a
// separate page so that a selected conversation cannot displace another row.
export function useChatPages(
  snapshot: ChatSnapshot | undefined,
  read: Read,
  kind: BrowseChats["kind"] | undefined,
  app?: Row["app"],
  allowOlder = true,
  product?: BrowseChats["product"],
  followReceipts?: (rows: Row[]) => void,
) {
  // An unfiltered snapshot cannot establish a Product link, even when short.
  const settlement = kind === "settlement";
  const enabled = snapshot && (settlement || product || snapshot.threads.length === 50) && kind && (kind === "chats" || !!snapshot.routes);
  const scope = enabled ? [kind, app ?? "all", product?.id, product?.revision].join("/") : "";
  const [navigation, setNavigation] = useState<{ scope: string; stack: Anchor[] }>({ scope: "", stack: [] });
  const stack = navigation.scope === scope ? navigation.stack : [];
  const before = allowOlder ? stack.at(-1) ?? null : null;
  // Local relay expiry only changes capabilities. Keep the current history
  // page and the original settlement check deadline until new rows arrive.
  const generation=snapshot?.threads;
  const [result, setResult] = useState<{
    scope: string;
    before: Anchor;
    data?: ChatSnapshot;
    error?: boolean;
    generation: ChatSnapshot["threads"];
  }>();
  const [retry, setRetry] = useState(0);
  const target = useRef<HTMLDivElement>(null);
  const focus = useRef(false);

  useEffect(() => {
    if (scope !== navigation.scope || (!allowOlder && navigation.stack.length)) {
      focus.current = false;
      setNavigation({ scope, stack: [] });
      setResult(undefined);
    }
  }, [scope, navigation, allowOlder]);

  useEffect(() => {
    if (!scope || !generation || !kind) return;
    const controller = new AbortController();
    const input: BrowseChats = { action: "browse", kind, app: app ?? null, before,
      ...(product && { product: { id: product.id, revision: product.revision } }) };
    const identity = { scope, before, generation };
    void read(input, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        checkPage(data, input);
        setResult({ ...identity, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ ...identity, error: true });
      });
    return () => controller.abort();
  }, [scope, kind, app, before, generation, read, retry, product]);

  const current = result?.scope === scope && result.before === before ? result : undefined;
  const pending = current?.generation !== generation;
  useEffect(() => {
    if (focus.current && current && !pending) {
      focus.current = false;
      target.current?.focus();
    }
  }, [current, pending]);
  const label = kind === "chats" ? "chats" : settlement ? "closed tasks" : "tasks";
  const page = (kind === "product-tasks" || settlement) && pending ? undefined : current?.data;
  const rows = page?.threads ?? (before || product || settlement ? [] : (generation ?? []));
  // Check only the visible follow-up page. Never repeat an organization
  // request. Stop after the two-minute claim window and one final check.
  const follow = settlement && rows.some(row => row.t3Status === "pending") ? followReceipts : undefined;
  useEffect(() => {
    if (!follow || !generation) return;
    const controller = new AbortController();
    const input: BrowseChats = { action: "browse", kind: "settlement", app: app ?? null, before };
    const identity = { scope, before, generation };
    const until = Date.now() + 135_000;
    const tick = async () => {
      if (controller.signal.aborted || Date.now() >= until) return;
      if (!document.hidden) {
        try {
          const data = await read(input, controller.signal);
          if (controller.signal.aborted) return;
          checkPage(data, input);
          follow(data.threads);
          setResult({ ...identity, data });
          if (!data.threads.some(row => row.t3Status === "pending")) return;
        } catch {
          if (controller.signal.aborted) return;
          follow([]);
          setResult({ ...identity, error: true });
          return;
        }
      }
      timer = window.setTimeout(tick, 12_000);
    };
    let timer = window.setTimeout(tick, 12_000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [scope, app, before, generation, read, follow]);

  const go = (stack: Anchor[]) => {
    focus.current = true;
    setNavigation({ scope, stack });
  };
  const last = rows.at(-1);
  const controls = scope && (
    <div
      ref={target}
      tabIndex={-1}
      aria-label={label + " pages"}
      className="flex flex-wrap items-center gap-2 text-sm"
      role="group"
    >
      {current?.error ? (
        <>
          <span role="status">{product ? "Couldn’t verify these " + label + ". Refresh Product if the record changed." : "Couldn’t load all " + label + "."}</span>
          <FormButton
            size="sm"
            onClick={() => {
              setResult(undefined);
              setRetry((n) => n + 1);
            }}
          >
            Retry {label}
          </FormButton>
        </>
      ) : pending && !page ? (
        <span role="status">Checking {label}…</span>
      ) : (
        <>
          {before && <span role="status">Page {stack.length + 1}</span>}
          {page?.page?.more && last && (
            <FormButton
              size="sm"
              disabled={pending}
              onClick={() => go([...stack, { id: last.id, updated: last.updated }])}
            >
              Older {label}
            </FormButton>
          )}
        </>
      )}
      {before && (
        <FormButton size="sm" onClick={() => go(stack.slice(0, -1))}>
          Newer {label}
        </FormButton>
      )}
      {stack.length > 1 && (
        <FormButton size="sm" onClick={() => go([])}>
          Latest {label}
        </FormButton>
      )}
    </div>
  );
  return {
    rows,
    controls,
    more: page?.page?.more,
    error: current?.error,
    older: !!before,
    checking: !!scope && pending,
  };
}

export type ProductTaskAccess = {
  snapshot: ChatSnapshot;
  read: (input: BrowseChats | ChangeRequest | { action: "read"; threadId: string }, signal: AbortSignal) => Promise<ChatSnapshot>;
  busy: boolean;
};

export function ProductTasks({ access, product, app, open }: {
  access: ProductTaskAccess;
  product: NonNullable<BrowseChats["product"]>;
  app: Row["app"];
  open: (row: Row) => void;
}) {
  const page = useChatPages(access.snapshot, access.read, "product-tasks", app, true, product);
  const [expanded, setExpanded] = useState(false);
  return <section aria-label="Open Ask AI tasks" className="space-y-1">
    <h6 className="font-medium">Open Ask AI tasks</h6>
    {page.rows.length > 0 && <ul className="divide-y divide-form-line">
      {page.rows.slice(0, expanded ? 50 : 3).map(row => <li key={row.id}>
        <button type="button" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 py-2 text-left"
          disabled={access.busy} onClick={() => open(row)}>
          <span className="min-w-0 grow basis-36 [overflow-wrap:anywhere]">{row.title}
            {row.productRevision !== product.revision && <span className="block text-xs text-form-muted">
              Linked at revision {row.productRevision}
            </span>}
          </span>
          <span className={row.task?.state === "attention" ? "font-semibold text-form-accent" : "text-form-muted"}>
            {row.task?.label}
          </span>
        </button>
      </li>)}
    </ul>}
    {!page.rows.length && !page.error && !page.checking && <p className="text-form-muted">
      {page.older ? "No older open tasks." : "No open Ask AI tasks linked to this product in this edition."}
    </p>}
    {page.rows.length > 3 && <FormButton size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "Show fewer tasks" : `Show ${page.rows.length - 3} more tasks`}
    </FormButton>}
    {page.controls}
  </section>;
}
