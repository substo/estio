import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ownerLookup, type OwnerLookup } from "@/lib/build/owner-lookup-api";
import type { OwnerOverviewRequest } from "@/lib/build/product-overview-api";
import { BuildRequestError, useBuildRequests } from "./access-boundary";

export type LookupProduct = OwnerLookup["products"][number];
export type LookupEdition = OwnerOverviewRequest["target"]["app"];

export function parseLookup(value: unknown) {
  const parsed = ownerLookup.safeParse(value);
  if (parsed.success && new Set(parsed.data.products.map(product => product.id)).size === parsed.data.products.length)
    return parsed.data;
}

export function matchesProduct(subject: {
  id: string; revision: number; app: LookupEdition; kind: string; name: string; scope: string;
}, product: LookupProduct, app: LookupEdition) {
  return subject.id === product.id && subject.revision === product.revision && subject.app === app &&
    subject.kind === product.kind && subject.name === product.name && subject.scope === product.app;
}

type Read<T> = { status: "loading" } | { status: "error" } | { status: "ready"; value: T };

export function useLookupRead<T>(refresh: () => void) {
  const { isDenied, invalidateWorkspace } = useBuildRequests();
  const [result, setResult] = useState<Read<T>>();
  const active = useRef<symbol | null>(null);
  const clear = useCallback(() => {
    active.current = null;
    setResult(undefined);
  }, []);
  useLayoutEffect(() => () => { active.current = null; }, []);

  const run = useCallback(async (read: (current: () => boolean) => Promise<T>) => {
    if (active.current || isDenied()) return;
    const token = Symbol();
    active.current = token;
    const current = () => active.current === token && !isDenied();
    setResult({ status: "loading" });
    try {
      // Keep obsolete requests under the access signal so a late denial still clears the view.
      const value = await read(current);
      if (!current()) return;
      setResult({ status: "ready", value });
      return value;
    } catch (error) {
      if (!current()) return;
      if (error instanceof BuildRequestError && error.status === 409) refresh();
      else if (error instanceof BuildRequestError && error.status === 404) invalidateWorkspace();
      else setResult({ status: "error" });
    } finally {
      if (active.current === token) active.current = null;
    }
  }, [invalidateWorkspace, isDenied, refresh]);
  return { result, clear, run };
}
