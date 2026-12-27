"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FormButton, FormPage, FormScope } from "@/components/form";
import type { OwnerIdentityRequest, PageFeatureReviewRequest } from "@/lib/build/product-identity-api";
import { libraryReadHeader } from "@/lib/build/library-owner-check-api";
import type { OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { pinCommand, pinResponseFor, type PinCommand, type PinResponse } from "@/lib/build/review-pin-api";
import { auditCommand, auditResponseFor, type AuditCommand, type AuditResult } from "@/lib/build/routing-audit-api";
import { routingCommand, routingHeader, routingResponse, type RoutingCommand } from "@/lib/build/routing-clarification-api";
import { associationDisabled, associationReceiptFor, associationRequest, associationReviewFor, type LibraryAssociationRequest } from "@/lib/build/review-note-association-api";
import type { LibraryLinkRequest } from "@/lib/build/pilot/library-links-api";
import type { RuleRequest } from "@/lib/build/pilot/rule-api";
import type { PageFeatureInput } from "@/lib/build/pilot/page-feature-api";
import type { SetupRequest } from "@/lib/build/pilot/setup-api";
import type { AtlasRequest } from "@/lib/build/pilot/atlas-api";
import type { ProductLinkQuery } from "@/lib/build/product-links";
import { guidanceErrors, guidanceFailure, reviewRequest, shareRequest, type ReviewRequest, type ShareRequest } from "@/lib/build/review-guidance-api";
import { filedCommentObservations } from "./filed-comment-observations";
import { DearBuildNavigation } from "./navigation";

type BuildRequests = {
  read: <T>(query?: string, timeout?: AbortSignal) => Promise<T>;
  readWorkspace: () => Promise<unknown>;
  invalidateWorkspace: () => void;
  denyAccess: () => void;
  readDiscussion: (id: string) => Promise<unknown>;
  pilotSetup: (input: SetupRequest | PageFeatureInput | RuleRequest | LibraryLinkRequest | AtlasRequest) => Promise<unknown>;
  readProductLink: (query: ProductLinkQuery) => Promise<unknown>;
  productIdentity: (input: OwnerIdentityRequest | PageFeatureReviewRequest) => Promise<unknown>;
  productMemory: (input: OwnerMemoryRequest) => Promise<unknown>;
  productEvidence: (input: Extract<OwnerMemoryRequest,{action:"overview"|"preview"}>) => Promise<unknown>;
  pinCorrection: (input:PinCommand) => Promise<PinResponse>;
  routingFeedback: (input:AuditCommand) => Promise<AuditResult>;
  routing: (input: RoutingCommand) => Promise<unknown>;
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

export class UnexpectedBuildStatus extends Error {}

export function useBuildRequests() {
  const requests = useContext(Requests);
  if (!requests) throw new Error("DearBuild requests require an access boundary.");
  return requests;
}

export function DearBuildAccess({ current, children, showNavigation = true }: {
  current: "Workspace" | "Design"; children: ReactNode; showNavigation?: boolean;
}) {
  const [closed, setClosed] = useState<"denied" | "changed">();
  const [controller] = useState(() => new AbortController());
  const [filedComments] = useState(filedCommentObservations);
  const isDenied = useCallback(() => controller.signal.aborted, [controller]);
  const denyAccess = useCallback(() => {
    controller.abort();
    setClosed("denied");
  }, [controller]);
  const invalidateWorkspace = useCallback(() => {
    controller.abort();
    setClosed("changed");
  }, [controller]);
  const request = useCallback(async <T,>(query: string, options: RequestInit, exactStatus = false): Promise<T> => {
    const access = controller.signal;
    access.throwIfAborted();
    const signal = options.signal ? AbortSignal.any([access, options.signal]) : access;
    const response = await fetch(`/api/build${query}`, { ...options, signal });
    access.throwIfAborted();
    if (response.status === 401 || response.status === 403) {
      // Latch before React renders. Concurrent responses and callbacks can finish in the meantime.
      denyAccess();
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
      if (query === "/review-note-association" && new Headers(options.headers).has(routingHeader)) {
        throw new BuildRequestError(response.status, "Routing check failed");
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
    if (exactStatus && response.status !== 200) throw new UnexpectedBuildStatus("Unexpected response status");
    const data: T = await response.json();
    access.throwIfAborted();
    return data;
  }, [controller, denyAccess]);
  const read = useCallback(<T,>(query = "", timeout?: AbortSignal) =>
    request<T>(query, { cache: "no-store", signal: timeout }), [request]);
  const readWorkspace = useCallback(() => request<unknown>("", {
    cache: "no-store", mode: "same-origin", redirect: "error", signal: AbortSignal.timeout(10_000),
  }, true), [request]);
  // Keep obsolete reads under the session signal. Even a late denial must reach the boundary.
  const readDiscussion = useCallback((id: string) =>
    request<unknown>("?talk=" + encodeURIComponent(id), { cache: "no-store", mode: "same-origin", redirect: "error" }, true), [request]);
  const readProductLink = useCallback((query: ProductLinkQuery) =>
    request<unknown>("/product-link", { method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(query) }, true), [request]);
  const pilotSetup = useCallback((input: SetupRequest | PageFeatureInput | RuleRequest | LibraryLinkRequest | AtlasRequest) =>
    request<unknown>("/pilot-setup", { ...(("draft" in input || input.action === "review-library-links" || input.action.endsWith("-library-link") || input.action.endsWith("-page-feature") || input.action.endsWith("-atlas")) && {signal:AbortSignal.timeout(15000)}), method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(input) }, true), [request]);
  const productIdentity = useCallback((input: OwnerIdentityRequest | PageFeatureReviewRequest) =>
    request<unknown>("/product-identity", { method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), [request]);
  const memoryRequest = useCallback((input: OwnerMemoryRequest, includeCheck: boolean) =>
    request<unknown>("/product-memory", { method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
      ...(input.action==="read-review-note-routing" && {signal:AbortSignal.timeout(12000)}),
      headers: { "content-type": "application/json", ...(includeCheck ? { [libraryReadHeader]: "v1" } : {}) },
      body: JSON.stringify(input) }), [request]);
  const productMemory = useCallback((input:OwnerMemoryRequest) => memoryRequest(input,false), [memoryRequest]);
  const productEvidence = useCallback<BuildRequests["productEvidence"]>(input => memoryRequest(input,true), [memoryRequest]);
  const pinCorrection = useCallback(async (input:PinCommand) => {
    const value = await request<unknown>("/review-note-association", {
      method:"POST", cache:"no-store", mode:"same-origin", redirect:"error",
      headers:{"content-type":"application/json",[routingHeader]:"pin-v1"},
      body:JSON.stringify(pinCommand.parse(input)),
    }, true);
    return pinResponseFor(input).parse(value);
  }, [request]);
  const routingFeedback = useCallback(async (input:AuditCommand) => {
    const value = await request<unknown>("/review-note-association", {
      method:"POST", cache:"no-store", mode:"same-origin", redirect:"error",
      headers:{"content-type":"application/json",[routingHeader]:"audit-v1"},
      body:JSON.stringify(auditCommand.parse(input)),
    }, true);
    return auditResponseFor(input).parse(value);
  }, [request]);
  const routing = useCallback(async (input: RoutingCommand) => {
    const value = await request<unknown>("/review-note-association", {
      method:"POST", cache:"no-store", mode:"same-origin", redirect:"error",
      ...((input.operation==="recover" || input.operation==="confirm") && {signal:AbortSignal.timeout(12000)}),
      headers:{"content-type":"application/json", [routingHeader]:"v1"},
      body:JSON.stringify(routingCommand.parse(input)),
    }, true);
    return routingResponse.parse(value);
  }, [request]);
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
  if (closed) return <AccessClosed current={current} showNavigation={showNavigation && closed === "denied"} reason={closed} />;
  return <Requests.Provider value={{ read, readWorkspace, invalidateWorkspace, denyAccess, readDiscussion, readProductLink, pilotSetup, productIdentity, productMemory, productEvidence, association, pinCorrection, routing, routingFeedback, guidance, filedComments, command, isDenied }}>{children}</Requests.Provider>;
}

function AccessClosed({ current, showNavigation, reason }: {
  current: "Workspace" | "Design"; showNavigation: boolean; reason: "denied" | "changed";
}) {
  const reload = useRef<HTMLButtonElement>(null);
  useEffect(() => { reload.current?.focus(); }, []);
  const Heading = current === "Workspace" || !showNavigation ? "h2" : "h1";
  return <FormScope frame className="min-h-dvh">
    <FormPage width="page" frame={false} className="grid-cols-1">
      {showNavigation ? <DearBuildNavigation current={current} /> : <h1 className="fm-title fm-title--compact">DearBuild</h1>}
      <section className="space-y-2 rounded-lg bg-form-soft p-3">
        <div role="alert">
          <Heading className="font-medium">{reason === "denied" ? "DearBuild access denied" : "DearBuild response changed"}</Heading>
          <p id="dearbuild-access-recovery" className="text-sm text-muted-foreground">{reason === "denied"
            ? "Sign in with an authorized Estio account, then reload DearBuild."
            : "Reload DearBuild to check what is available."}</p>
        </div>
        <FormButton ref={reload} size="sm" aria-describedby="dearbuild-access-recovery" onClick={() => window.location.reload()}>Reload DearBuild</FormButton>
      </section>
    </FormPage>
  </FormScope>;
}
