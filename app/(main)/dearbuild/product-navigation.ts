"use client";
import { useEffect, useLayoutEffect, useState } from "react";
import { useCommittedCallback } from "./use-committed-callback";
import { id } from "@/lib/build/contract";
import { defaultFilters, type Feature, type Filters } from "@/lib/build/features";
import { productHash, productLinkResult, type ProductLinkResult, type ProductTarget } from "@/lib/build/product-links";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import { productDestination, type Destination, type Lookup, type ProductSnapshot } from "./product-destination";
import { selectTalkSubject } from "./talk-selection";

type Visit = Lookup & { hash: string; version: number };
type Navigation = Visit & (
  | { kind: "pending" }
  | { kind: "received"; result: ProductLinkResult }
  | { kind: "invalid" | "unavailable" | "changed" }
  | { kind: "resolved"; result: ProductLinkResult; target: Destination }
);

export function useProductNavigation(snapshot: ProductSnapshot | null, version: number, failed: boolean, talking: boolean) {
  const { readProductLink, isDenied } = useBuildRequests();
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [navigation, setNavigation] = useState<Navigation | null>(null);
  const cancel = () => setNavigation(null);
  const changeFilters = (next: Filters) => {
    setFilters(next);
    cancel();
  };
  function lookup({ query, displayOnly }: Lookup, app: Filters["app"], waitFor = version) {
    setNavigation({ kind: "pending", query: { ...query, app }, displayOnly, hash: location.hash, version: waitFor });
  }
  function follow(target: ProductTarget, waitFor = version) {
    if (!id.safeParse(target.id).success) {
      setNavigation({ kind: "invalid", query: { hash: "" }, hash: location.hash, version });
      return;
    }
    const hash = productHash(target);
    if (location.hash !== hash) history.pushState(null, "", hash);
    lookup({ query: { hash } }, filters.app, waitFor);
  }
  function followEntry(entry: Feature) {
    const node = snapshot?.nodes.find(n => n.id === entry.nodeId);
    if (node?.id === entry.id && selectTalkSubject(node)) follow({ kind: "subject", id: entry.id });
    // A display button must never turn into a raw job or a redirect on reload.
    else {
      if (location.hash) history.pushState(null, "", location.pathname + location.search);
      lookup({ query: { hash: "#" + entry.id }, displayOnly: true }, filters.app);
    }
  }
  const readHash = useCommittedCallback(() => {
    if (location.hash) lookup({ query: { hash: location.hash } }, filters.app);
    else cancel();
  });
  const ready = !!snapshot;
  useEffect(() => {
    if (!ready) return;
    readHash();
    const changed = () => readHash();
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, [ready, readHash]);

  useLayoutEffect(() => {
    if (!navigation || !snapshot) return;
    const visit = navigation;
    const changed = () => setNavigation({ ...visit, kind: "changed" });
    if (visit.kind === "resolved") {
      // A poll can invalidate an open task, but cannot move it to a new owner or reopen it.
      const previous = visit.target;
      if (version === visit.version || (previous.kind !== "entry" && previous.kind !== "summary")) return;
      const next = productDestination(visit, visit.result, snapshot, filters);
      if (previous.kind !== next.kind || (previous.kind === "entry" && next.kind === "entry" &&
        (previous.entry.id !== next.entry.id || previous.entry.nodeId !== next.entry.nodeId ||
          previous.entry.kind !== next.entry.kind || previous.entry.app !== next.entry.app ||
          (visit.result.kind === "display" && previous.entry.jobIds.join() !== next.entry.jobIds.join())))) changed();
      return;
    }
    if (visit.kind !== "pending" && visit.kind !== "received") return;
    if (talking || isDenied() || location.hash !== visit.hash) return cancel();
    // Review in Product waits for its own snapshot refresh, never a later one.
    if (version < visit.version) return;
    if (version !== visit.version || failed) return changed();

    // A snapshot and a link response can finish in the same React batch.
    // Commit selection and filter changes only after checking that batch's version.
    if (visit.kind === "received") {
      const target = productDestination(visit, visit.result, snapshot, filters);
      if (target.kind === "entry") {
        if ("alias" in visit.query && visit.result.kind === "subject") {
          const hash = productHash(visit.result);
          if (hash !== location.hash) history.pushState(null, "", hash);
        }
        const { status } = target.entry;
        setFilters({ ...filters, q: "alias" in visit.query ? undefined : filters.q,
          statuses: filters.statuses.includes(status) ? filters.statuses : [...filters.statuses, status] });
      }
      setNavigation({ ...visit, kind: "resolved", result: visit.result, target });
      return;
    }
    let obsolete = false;
    function finish(next: Navigation) {
      if (!obsolete && !isDenied() && location.hash === visit.hash)
        setNavigation(current => current === visit ? next : current);
    }
    void readProductLink(visit.query).then(value => {
      const parsed = productLinkResult.safeParse(value);
      finish(parsed.success ? { ...visit, kind: "received", result: parsed.data } : { ...visit, kind: "unavailable" });
    }).catch(error => {
      finish({ ...visit, kind: error instanceof BuildRequestError && error.status === 400 ? "invalid" : "unavailable" });
    });
    // Do not abort the fetch. The access boundary must still receive a late 401/403.
    return () => { obsolete = true; };
  }, [navigation, snapshot, version, filters, failed, talking, readProductLink, isDenied]);

  const target = navigation?.kind === "resolved" ? navigation.target
    : navigation?.kind === "received" ? null : navigation;
  function chooseApp(app: Filters["app"]) {
    changeFilters({ ...filters, app });
    if (navigation && app && target?.kind === "choose-app") lookup(navigation, app);
  }
  return { filters, changeFilters, chooseApp, target, follow, followEntry, cancel,
    findName: () => lookup({ query: { alias: filters.q ?? "" } }, filters.app),
    retry: () => navigation && lookup(navigation, filters.app),
    retryUnfiltered: () => {
      if (!navigation) return;
      changeFilters(defaultFilters);
      lookup(navigation, undefined);
    } };
}
export type ProductNavigation = ReturnType<typeof useProductNavigation>;
