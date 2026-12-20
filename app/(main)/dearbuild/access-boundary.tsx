"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FormButton, FormPage, FormScope } from "@/components/form";
import type { OwnerIdentityRequest, PageFeatureReviewRequest } from "@/lib/build/product-identity-api";
import type { OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { associationDisabled, associationReceiptFor, associationRequest, associationReviewFor, type LibraryAssociationRequest } from "@/lib/build/review-note-association-api";
import type { ProductLinkQuery } from "@/lib/build/product-links";
import { guidanceErrors, guidanceFailure, reviewRequest, shareRequest, type ReviewRequest, type ShareRequest } from "@/lib/build/review-guidance-api";
import { filedCommentObservations } from "./filed-comment-observations";
import { DearBuildNavigation } from "./navigation";

type BuildRequests = {
  read: <T>(query?: string, timeout?: AbortSignal) => Promise<T>;
  readDiscussion: (id: string) => Promise<unknown>;
  readProductLink: (query: ProductLinkQuery) => Promise<unknown>;
  productIdentity: (input: OwnerIdentityRequest | PageFeatureReviewRequest) => Promise<unknown>;
  productMemory: (input: OwnerMemoryRequest) => Promise<unknown>;
  association: (input: LibraryAssociationRequest) => Promise<unknown>;
  guidance: (input: GuidanceRequest) => Promise<unknown>;
  filedComments: ReturnType<typeof filedCommentObservations>;
  command: <T>(input: unknown, exactStatus?: boolean) => Promise<T>;
  isDenied: () => boolean;
};

export type GuidanceRequest = { kind: "review"; input: ReviewRequest } | { kind: "share"; input: ShareRequest };

const Requests = createContext<BuildRequests | null>(null);

export class BuildRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function useBuildRequests() {
  const requests = useContext(Requests);
  if (!requests) throw new Error("DearBuild requests require an access boundary.");
  return requests;
}

export function DearBuildAccess({ current, children }: { current: "Workspace" | "Design"; children: ReactNode }) {
  const [denied, setDenied] = useState(false);
  const [controller] = useState(() => new AbortController());
  const [filedComments] = useState(filedCommentObservations);
  const isDenied = useCallback(() => controller.signal.aborted, [controller]);
  const request = useCallback(async <T,>(query: string, options: RequestInit, exactStatus = false): Promise<T> => {
    const access = controller.signal;
    access.throwIfAborted();
    const signal = options.signal ? AbortSignal.any([access, options.signal]) : access;
    const response = await fetch(`/api/build${query}`, { ...options, signal });
    if (response.status === 401 || response.status === 403) {
      // Latch before React renders. Concurrent responses and callbacks can finish in the meantime.
      controller.abort();
      setDenied(true);
    }
    access.throwIfAborted();
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      access.throwIfAborted();
      if (query === "/review-guidance" || query === "/review-guidance-share") {
        const status = response.status as keyof typeof guidanceErrors;
        if (Object.hasOwn(guidanceErrors, status) && guidanceFailure(status).safeParse(error).success) {
          throw new BuildRequestError(status, guidanceErrors[status]);
        }
        throw new Error("Unexpected guidance response");
      }
      if (query === "/review-note-association") {
        // Only a matching status and strict body can change the recovery action.
        const message = response.status === 404 && associationDisabled.safeParse(error).success
          ? associationDisabled.shape.error.value
          : response.status === 400 ? "Invalid review note association"
          : response.status === 409 ? "Review note association conflict"
          : response.status === 503 ? "Review note association unavailable" : undefined;
        if (message && error?.error === message && Object.keys(error).length === 1) {
          throw new BuildRequestError(response.status, message);
        }
        throw new Error("Unexpected filing response");
      }
      const valid = (query !== "/product-memory" && query !== "/product-identity") || (error && typeof error.error === "string" && Object.keys(error).length === 1);
      throw new BuildRequestError(response.status, valid ? error?.error ?? "DearBuild request failed." : "DearBuild request failed.");
    }
    if (query === "/product-identity" && response.status !== 200) throw new Error("Unexpected product identity response");
    if (query === "/product-memory" && response.status !== 200) throw new Error("Unexpected product memory response");
    if (exactStatus && response.status !== 200) throw new Error("Unexpected response status");
    const data: T = await response.json();
    access.throwIfAborted();
    return data;
  }, [controller]);
  const read = useCallback(<T,>(query = "", timeout?: AbortSignal) =>
    request<T>(query, { cache: "no-store", signal: timeout }), [request]);
  // Keep obsolete reads under the session signal. Even a late denial must reach the boundary.
  const readDiscussion = useCallback((id: string) =>
    request<unknown>("?talk=" + encodeURIComponent(id), { cache: "no-store", mode: "same-origin", redirect: "error" }, true), [request]);
  const readProductLink = useCallback((query: ProductLinkQuery) =>
    request<unknown>("/product-link", { method: "POST", cache: "no-store", mode: "same-origin",
      headers: { "content-type": "application/json" }, body: JSON.stringify(query) }), [request]);
  const productIdentity = useCallback((input: OwnerIdentityRequest | PageFeatureReviewRequest) =>
    request<unknown>("/product-identity", { method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), [request]);
  const productMemory = useCallback((input: OwnerMemoryRequest) =>
    request<unknown>("/product-memory", { method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), [request]);
  const association = useCallback(async (input: LibraryAssociationRequest) => {
    const command = associationRequest.parse(input);
    const change = command.action === "file" || command.action === "unfile";
    if (change) filedComments.beginChange();
    try {
      const value = await request<unknown>("/review-note-association", { method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
        headers: { "content-type": "application/json" }, body: JSON.stringify(command) }, true);
      if (change) {
        const receipt = associationReceiptFor(command).safeParse(value);
        if (receipt.success && receipt.data) filedComments.remember(command.eventId, receipt.data.revision);
      } else if (command.action === "review") {
        const review = associationReviewFor(command.eventId).safeParse(value);
        if (review.success && review.data?.current) filedComments.remember(command.eventId, review.data.current.revision, true);
      }
      return value;
    } finally {
      if (change) filedComments.endChange();
    }
  }, [request, filedComments]);
  const guidance = useCallback(({ kind, input }: GuidanceRequest) => {
    const body = kind === "share" ? shareRequest.parse(input) : reviewRequest.parse(input);
    return request<unknown>(kind === "share" ? "/review-guidance-share" : "/review-guidance", {
      method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }, true);
  }, [request]);
  const command = useCallback(<T,>(input: unknown, exactStatus = false) =>
    request<T>("", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }, exactStatus), [request]);

  // Unmount the whole view, including portaled sheets and state held by their children.
  if (denied) return <AccessDenied current={current} />;
  return <Requests.Provider value={{ read, readDiscussion, readProductLink, productIdentity, productMemory, association, guidance, filedComments, command, isDenied }}>{children}</Requests.Provider>;
}

function AccessDenied({ current }: { current: "Workspace" | "Design" }) {
  const reload = useRef<HTMLButtonElement>(null);
  useEffect(() => { reload.current?.focus(); }, []);
  const Heading = current === "Workspace" ? "h2" : "h1";
  return <FormScope frame className="min-h-dvh">
    <FormPage width="page" frame={false} className="grid-cols-1">
      <DearBuildNavigation current={current} />
      <section className="space-y-2 rounded-lg bg-form-soft p-3">
        <div role="alert">
          <Heading className="font-medium">DearBuild access denied</Heading>
          <p id="dearbuild-access-recovery" className="text-sm text-muted-foreground">Sign in with an authorized Estio account, then reload DearBuild.</p>
        </div>
        <FormButton ref={reload} size="sm" aria-describedby="dearbuild-access-recovery" onClick={() => window.location.reload()}>Reload DearBuild</FormButton>
      </section>
    </FormPage>
  </FormScope>;
}
