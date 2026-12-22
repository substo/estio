"use client";

import { useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import type { BrowseChats, ChatSnapshot } from "@/lib/build/owner-chat-api";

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
      (input.kind === "active" && (!row.task || row.task.state === "done"))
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
) {
  // An unfiltered snapshot cannot establish a Product link, even when short.
  const enabled = snapshot && (product || snapshot.threads.length === 50) && kind && (kind === "chats" || !!snapshot.routes);
  const scope = enabled ? [kind, app ?? "all", product?.id, product?.revision].join("/") : "";
  const [navigation, setNavigation] = useState<{ scope: string; stack: Anchor[] }>({ scope: "", stack: [] });
  const stack = navigation.scope === scope ? navigation.stack : [];
  const before = allowOlder ? stack.at(-1) ?? null : null;
  const [result, setResult] = useState<{
    scope: string;
    before: Anchor;
    data?: ChatSnapshot;
    error?: boolean;
    snapshot: ChatSnapshot;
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
    if (!scope || !snapshot || !kind) return;
    const controller = new AbortController();
    const input: BrowseChats = { action: "browse", kind, app: app ?? null, before,
      ...(product && { product: { id: product.id, revision: product.revision } }) };
    const identity = { scope, before, snapshot };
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
  }, [scope, kind, app, before, snapshot, read, retry, product]);

  const current = result?.scope === scope && result.before === before ? result : undefined;
  const pending = current?.snapshot !== snapshot;
  useEffect(() => {
    if (focus.current && current && !pending) {
      focus.current = false;
      target.current?.focus();
    }
  }, [current, pending]);
  const label = kind === "active" ? "tasks" : "chats";
  const page = current?.data;
  const rows = page?.threads ?? (before || product ? [] : (snapshot?.threads ?? []));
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
          <span role="status">{product ? "Couldn’t verify these chats. Refresh Product if the record changed." : "Couldn’t load all " + label + "."}</span>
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
