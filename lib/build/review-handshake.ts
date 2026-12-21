// Browser only. No installation on import. The two hosts supply live, trusted
// identity from their own app state. Never derive it from a message or the DOM.
import {
  normalizeLibraryReviewNote, normalizeLibraryReviewSelection, savedLibraryReviewSelection,
  type LibraryReviewSelection, type PreparedLibraryReviewNote,
} from "./review-note";
import {
  cancelReservation, collect, documentHeader, endpoint, launchHeader, library, privateResponse, proofFormat,
  requireValid, reserveBlank, reservedResponse, reservedSelector, send, verifyReservedHeaders,
} from "./review-reservation";

type Identity = Readonly<{ account: string; session: string; location: string }>;
export type ReviewHost = {
  current(): Identity | null;
  /** Abort on any change (including a change back), logout or host disposal. */
  signal: AbortSignal;
  /** Only for a previously matched host. Emit change synchronously on both edges. */
  revalidation?: Readonly<{ pending(): boolean; changes: EventTarget }>;
};
export type LibraryReview = Readonly<{ check(): Promise<boolean>; end(): Promise<boolean> }>;

type Capture = Readonly<{ selection: LibraryReviewSelection }>;
type Receipt = Readonly<{ eventId: string; recordedAt: string }>;
export type BindLibraryReviewSave = {
  readonly selectionSource?: "reviewer-reported";
  (capture: Capture, current: () => Capture | null):
    (note: PreparedLibraryReviewNote, signal: AbortSignal, click?: MouseEvent) => Promise<Receipt | undefined>;
};

const origin = "https://estio.co";
const launcher = origin + "/dearbuild";
const timeout = 15_000;
const selectorFormat = /^[a-f0-9]{32}$/;

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function randomHex() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

function digest(value: string) {
  const bytes = new TextEncoder().encode(value);
  try {
    // Web Crypto copies the input before returning the promise.
    return crypto.subtle.digest("SHA-256", bytes).then(hash => hex(new Uint8Array(hash)));
  } finally { bytes.fill(0); }
}

function at(tab: Window, url: string, doc: Document) {
  return !tab.closed && tab.top === tab && tab.location.origin === origin && tab.location.href === url &&
    tab.document === doc && doc.defaultView === tab;
}

function identity(host: ReviewHost): Identity {
  const value = host.current();
  requireValid(!host.signal.aborted && value && typeof value.account === "string" && value.account.trim() &&
    typeof value.session === "string" && value.session.trim() && typeof value.location === "string" &&
    /^[A-Za-z0-9_-]{1,255}$/.test(value.location));
  return Object.freeze({ account: value.account, session: value.session, location: value.location });
}

function same(host: ReviewHost, expected: Identity) {
  const value = identity(host);
  return value.account === expected.account && value.session === expected.session && value.location === expected.location;
}

// Use a synchronous, document-scoped rendezvous to check both hosts even while
// a port message, Web Lock or HTTP response is pending. No credential lives on
// the document. The separate bundles share only this symbol and wire protocol.
// Pick the receiver before the challenge. This hint contains no selection,
// grants no access and must still match the opener's placement handshake.
const locating = Symbol.for("estio.dearbuild.library.locating.v1");
type LaunchDocument = Document & { [locating]?: WeakSet<Window> };
export function isPlacementTab(owner: LaunchDocument) {
  return owner[locating]?.has(window) === true;
}

const attempted = new WeakSet<Document>();
const pending = Symbol.for("estio.dearbuild.library.pending.v1");
// null means a known recheck. An unexplained null identity still fails closed.
type Peer = { tab: Window; live(): boolean | null; signal: AbortSignal; changes?: EventTarget };
// Only boolean checks and a terminal result cross the synchronous rendezvous.
// The one saved selection uses the challenged port, never the document.
type PlacementChecks = { confirm(): Promise<boolean>; reattach(): void };
type PlacementOwner = {
  read(): Promise<LibraryReviewSelection | undefined>;
  reattach(): void;
  closed(): void;
};
type Waiting = Document & {
  [pending]?: (hello: string, challenge: string, expected: Identity, owner: Peer, target?: string, locate?: PlacementChecks) => Peer;
};

function context(host: ReviewHost, url: string, expected: Identity, owner?: Window): Peer {
  const doc = document, root = doc.documentElement;
  return {
    tab: window, signal: host.signal, changes: host.revalidation?.changes,
    live: () => at(window, url, doc) && doc.documentElement === root &&
      (!owner || window.opener === owner) && !host.signal.aborted &&
      (host.revalidation?.pending() ? null : same(host, expected)),
  };
}

function watch({ tab, signal: changed, changes }: Peer, signal: AbortSignal,
  stop: () => void, recheck: () => void) {
  changed.addEventListener("abort", stop, { signal });
  changes?.addEventListener("change", recheck, { signal });
  for (const event of ["pagehide", "popstate", "hashchange"]) tab.addEventListener(event, stop, { signal });
  tab.document.addEventListener("freeze", stop, { signal });
  const navigation = (tab as Window & { navigation?: EventTarget }).navigation;
  if (!navigation) stop();
  navigation?.addEventListener("navigate", stop, { signal });
  navigation?.addEventListener("currententrychange", stop, { signal });
}

function lifetime(local: Peer, suspensionChanged?: (suspended: boolean) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  const stop = () => controller.abort();
  let deadline = Date.now() + timeout;
  let elapsedLimit = performance.now() + timeout;
  let timer = window.setTimeout(stop, timeout);
  let peer: Peer | undefined;
  let established = false, generation = 0;
  let suspension: { deadline: number; elapsedLimit: number; timer: number } | undefined;

  // Keep monitoring both documents during a pause. A new focus event, even
  // in the other tab, cannot extend one continuous suspension or the session.
  function currentGeneration(): number | null {
    try {
      requireValid(!signal.aborted && Date.now() < deadline && performance.now() < elapsedLimit);
      if (suspension) requireValid(Date.now() < suspension.deadline && performance.now() < suspension.elapsedLimit);
      const here = local.live(), there = peer ? peer.live() : true;
      requireValid(!signal.aborted && (here === true || here === null) && (there === true || there === null));
      if (here === null || there === null) {
        // Never carry an Issue, Exchange, initial Check or selector across a pause.
        requireValid(established);
        if (!suspension) {
          generation++;
          suspension = { deadline: Date.now() + timeout, elapsedLimit: performance.now() + timeout,
            timer: window.setTimeout(stop, timeout) };
          suspensionChanged?.(true);
        }
        return null;
      }
      if (suspension) {
        clearTimeout(suspension.timer);
        suspension = undefined;
        suspensionChanged?.(false);
      }
      return signal.aborted || suspension ? null : generation;
    } catch {
      stop();
      return null;
    }
  }
  function verify() {
    requireValid(currentGeneration() !== null);
  }
  // Also catch a closed peer, which need not deliver pagehide. Timers may be
  // throttled in background tabs. Every continuation checks the deadline too.
  const poll = window.setInterval(currentGeneration, 250);
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    clearTimeout(suspension?.timer);
    clearInterval(poll);
  });
  watch(local, signal, stop, currentGeneration);
  return {
    local, verify, currentGeneration, stop, signal,
    bind(other: Peer) {
      peer = other;
      watch(other, signal, stop, currentGeneration);
      verify();
    },
    expireAt(time: number, elapsed: number) {
      deadline = time;
      elapsedLimit = elapsed;
      clearTimeout(timer);
      timer = window.setTimeout(stop, Math.min(time - Date.now(), elapsed - performance.now()));
      verify();
      established = true;
    },
  };
}

function message(target: Window | MessagePort, signal: AbortSignal, from?: Window) {
  return new Promise<MessageEvent>((resolve, reject) => {
    signal.throwIfAborted();
    const done = () => {
      target.removeEventListener("message", receive);
      target.removeEventListener("messageerror", fail);
      signal.removeEventListener("abort", fail);
    };
    function receive(event: Event) {
      const msg = event as MessageEvent;
      if (!msg.isTrusted || (from && (msg.origin !== origin || msg.source !== from ||
        msg.data?.type !== "dearbuild.library.v1"))) return;
      done();
      resolve(msg);
    }
    function fail() { done(); reject(new Error("Review unavailable")); }
    target.addEventListener("message", receive);
    target.addEventListener("messageerror", fail);
    signal.addEventListener("abort", fail);
  });
}

function request(action: "issue" | "exchange" | "check" | "end" | "note", tenant: string, proof: string,
  signal: AbortSignal, launch: string | undefined, body: string, reference?: string, report?: string) {
  const headers = new Headers({
    "Content-Type": "application/json", "X-Studio-Tenant": tenant,
    "X-DearBuild-Review-Action": action, "X-DearBuild-Review-Proof": proof,
  });
  if (launch) headers.set(launchHeader, launch);
  if (reference !== undefined) {
    requireValid(action === "exchange" && proofFormat.test(reference));
    headers.set(documentHeader, reference);
  }
  if (report !== undefined) {
    requireValid(action === "note" && launch && reservedSelector.test(launch));
    headers.set("X-DearBuild-Review-Report", report);
    // Stop before dispatch if the editor changed. After dispatch, the owner
    // permits this one immutable report to finish even if the page closes.
    // The original signal still prevents a stale UI from accepting a reply.
    signal.throwIfAborted();
    return send(headers, body, AbortSignal.timeout(timeout), true);
  }
  return send(headers, body, signal);
}

type Mode = "session" | "document" | "reserved";

function post(action: "issue" | "exchange" | "check" | "end", tenant: string, proof: string,
  signal: AbortSignal, mode: Mode, launch?: string, reference?: string) {
  const documentBound = mode !== "session";
  requireValid((documentBound && action === "exchange") === (reference !== undefined));
  if (mode === "reserved") requireValid(action === "issue" ? !launch : launch && reservedSelector.test(launch));
  const pending = request(action, tenant, proof, signal, launch, '{"routeTemplate":"/studio/library"}', reference);
  if (mode === "reserved") {
    return pending.then(response => reservedResponse(response, action === "issue" ? "issue" : "empty",
      () => signal.throwIfAborted()));
  }
  return acceptPost(pending, action === "issue", signal, documentBound);
}

async function acceptPost(pending: Promise<Response>, issue: boolean, signal: AbortSignal, documentBound: boolean) {
  const response = await pending;
  if (documentBound) requireValid(privateResponse(response));
  const selector = response.headers.get(launchHeader);
  requireValid(response.url === endpoint && !response.redirected && response.status === 204 &&
    (await response.arrayBuffer()).byteLength === 0);
  signal.throwIfAborted();
  if (issue) {
    requireValid(selector && selectorFormat.test(selector));
    return selector;
  }
  requireValid(selector === null);
}

// Bound the decoded stream even when Content-Length is missing or describes compressed bytes.
// Match the handler's small Response.json wire format, including duplicate-key rejection.
async function receipt(response: Response, eventId: string, reserved: boolean, verify: () => void): Promise<Receipt> {
  const reader = response.body?.getReader();
  requireValid(reader);
  try {
    if (reserved) verifyReservedHeaders(response.headers, false);
    const media = response.headers.get("content-type");
    requireValid(response.status === 200 && response.url === endpoint && !response.redirected &&
      !response.headers.has(launchHeader) && !response.headers.has("set-cookie") && privateResponse(response) &&
      media && /^application\/json(?:;\s*charset=utf-8)?$/i.test(media));
    const bytes = new Uint8Array(256);
    let offset = 0;
    for (;;) {
      const part = await reader.read();
      verify();
      if (part.done) break;
      requireValid(part.value.length <= bytes.length - offset);
      bytes.set(part.value, offset);
      offset += part.value.length;
    }
    const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, offset));
    const recordedAt = JSON.parse(source)?.recordedAt;
    requireValid(typeof recordedAt === "string" && recordedAt.length === 24 &&
      new Date(recordedAt).toISOString() === recordedAt && source === JSON.stringify({ eventId, recordedAt }));
    return Object.freeze({ eventId, recordedAt });
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function preparedBody(note: PreparedLibraryReviewNote, selection: string) {
  requireValid(Object.isFrozen(note) && Reflect.ownKeys(note).length === 2);
  const body: unknown = Object.getOwnPropertyDescriptor(note, "body")?.value;
  const eventId: unknown = Object.getOwnPropertyDescriptor(note, "eventId")?.value;
  requireValid(typeof body === "string" && body.length <= 65536 && new TextEncoder().encode(body).length <= 65536);
  const parsed = normalizeLibraryReviewNote(JSON.parse(body));
  // Compare to the exact prepareLibraryReviewNote format. Send the original string.
  requireValid(parsed && parsed.eventId === eventId && JSON.stringify(parsed.selection) === selection &&
    JSON.stringify(parsed) === body);
  return { body, eventId: parsed.eventId };
}

function bindEditor(active: ReturnType<typeof lifetime>, reserved: boolean, check: (caller: AbortSignal) => Promise<boolean>,
  send: (body: string, signal: AbortSignal, report?: string) => Promise<Response>,
  reportFor?: (body: string) => Promise<string>): BindLibraryReviewSave {
  const bind: BindLibraryReviewSave = (capture, current) => {
    const snapshot = normalizeLibraryReviewSelection(capture.selection);
    requireValid(snapshot);
    const selection = JSON.stringify(snapshot);
    // The editor keeps its frozen pair for retry. Do not retain draft text after editor disposal.
    let original: WeakSet<PreparedLibraryReviewNote> | undefined;
    let pending = false, closed = false;
    function attached() {
      try {
        requireValid(current() === capture &&
          JSON.stringify(normalizeLibraryReviewSelection(capture.selection)) === selection);
      } catch {
        closed = true;
      }
      requireValid(!closed);
    }
    requireValid(active.currentGeneration() !== null);
    attached();

    return async (note, caller, click) => {
      if (closed || pending || caller.aborted) return;
      pending = true;
      try {
        const generation = active.currentGeneration();
        if (generation === null) return;
        const signal = AbortSignal.any([active.signal, caller, AbortSignal.timeout(timeout)]);
        function verify() {
          requireValid(!signal.aborted && active.currentGeneration() === generation);
          attached();
          requireValid(!signal.aborted && active.currentGeneration() === generation);
        }
        verify();
        if (reportFor) {
          requireValid(click instanceof MouseEvent && click.isTrusted && click.type === "click" && click.eventPhase !== 0 &&
            click.target instanceof Element && click.target.ownerDocument === document &&
            click.target.closest('button[type="submit"]:enabled')?.closest('[role="dialog"]'));
        }
        requireValid(!original || original.has(note));
        const { body, eventId } = preparedBody(note, selection);
        original ??= new WeakSet([note]);
        // Hash only the validated, immutable wire string. A pause or target change
        // during Web Crypto invalidates this attempt before the final Check.
        const report = reportFor && await reportFor(body);
        if (reportFor) verify();
        // A fresh Check can refuse the attempt. Only the server transaction can authorize a write.
        requireValid(await check(caller));
        verify();
        const response = await send(body, signal, report);
        if ([401, 403, 404].includes(response.status)) active.stop();
        verify();
        const result = await receipt(response, eventId, reserved, verify);
        verify();
        closed = true;
        return result;
      } catch {
        // A missing receipt is ambiguous. Only another explicit call may try again.
        return;
      } finally {
        pending = false;
      }
    };
  };
  // The trusted picker gets its copy and its save capability from one binding.
  return reportFor ? Object.freeze(Object.assign(bind, { selectionSource: "reviewer-reported" as const })) : bind;
}

function freshLibrary(tab: Window, doc: Document, owner: Window) {
  const [entry] = tab.performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return at(tab, library, doc) && tab.opener === owner && doc.referrer === launcher && tab.history.length === 1 &&
    entry?.name === library && entry.type === "navigate" && entry.redirectCount === 0;
}

/** Call synchronously from the Review button's native click. True means only selector delivery was attempted. */
export function launchLibraryReview(click: MouseEvent, host: ReviewHost): Promise<boolean> {
  return launch(click, host);
}

type FormOpening = {
  open(active: ReturnType<typeof lifetime>, tenant: string): Promise<{ tab: Window; target: string }>;
  transfer(port: MessagePort): void;
  issued?(): void;
  signal: AbortSignal;
};

/** Prepare before enabling the native button. Dispose with cancel on unmount.
 * No seed, commitment, selector or document reference is returned to the host. */
export async function prepareReservedLibraryReview(host: ReviewHost, locate?: PlacementOwner) {
  const controller = new AbortController();
  const { signal } = controller;
  let seed = "";
  const cancel = () => controller.abort();
  try {
    const expected = identity(host);
    const local = context(host, launcher, expected);
    requireValid(local.live() && navigator.locks);
    watch(local, signal, cancel, cancel);
    signal.throwIfAborted();
    signal.addEventListener("abort", () => { seed = ""; });
    seed = randomHex();
    const commitment = await digest("library-v1:" + seed);
    requireValid(local.live() && !signal.aborted);
    let used = false, issued = false;
    return Object.freeze({
      cancel, signal,
      async launch(click: MouseEvent) {
        if (used || signal.aborted) return false;
        used = true;
        try {
          requireValid(local.live() && click instanceof MouseEvent && click.target instanceof Element &&
            click.target.closest("button:enabled") instanceof HTMLButtonElement);
          return await launch(click, host, {
            signal,
            open(active, tenant) {
              requireValid(local.live() && !signal.aborted && tenant === expected.location);
              return reserveBlank(active, tenant, commitment, () => {
                if (!issued && (seed || signal.aborted)) void cancelReservation(tenant, commitment).catch(() => {});
              });
            },
            issued() { issued = true; },
            transfer(port) {
              requireValid(seed && !signal.aborted);
              port.postMessage(seed);
              seed = "";
            },
          }, locate);
        } catch { return false; }
        finally { cancel(); }
      },
    });
  } catch { cancel(); }
}

/** Internal transport seam also used by the original form-first offline experiment. */
export function launchLibraryReviewForm(click: MouseEvent, host: ReviewHost, form: FormOpening) {
  return launch(click, host, form);
}

async function launch(click: MouseEvent, host: ReviewHost, form?: FormOpening, locate?: PlacementOwner): Promise<boolean> {
  let life: ReturnType<typeof lifetime> | undefined;
  let port: MessagePort | undefined;
  let clearHint: (() => void) | undefined;
  let sent = false;
  try {
    requireValid(click instanceof MouseEvent && click.isTrusted && click.type === "click" && click.eventPhase !== 0 &&
      click.target instanceof Element && click.target.ownerDocument === document && navigator.userActivation.isActive &&
      navigator.locks && at(window, launcher, document));
    const expected = identity(host);
    const active = lifetime(context(host, launcher, expected));
    life = active;
    active.verify();
    let tab: Window | null, target: string | undefined;
    if (form) {
      form.signal.throwIfAborted();
      form.signal.addEventListener("abort", active.stop, { signal: active.signal });
      ({ tab, target } = await form.open(active, expected.location));
      active.verify();
      requireValid(target && tab.name === target);
      const poll = window.setInterval(() => { if (tab?.closed) active.stop(); }, 100);
      active.signal.addEventListener("abort", () => clearInterval(poll));
    } else tab = window.open(library, "_blank");
    requireValid(tab && tab !== window);
    if (form && locate) {
      const tabs = (document as LaunchDocument)[locating] ??= new WeakSet<Window>();
      const opened = tab;
      tabs.add(opened);
      clearHint = () => tabs.delete(opened);
    }
    const hello = await message(window, active.signal, tab);
    active.verify();
    const doc: Waiting = tab.document;
    requireValid(freshLibrary(tab, doc, window) && hello.ports.length === 0 &&
      typeof hello.data.hello === "string" && proofFormat.test(hello.data.hello));
    const challenge = randomHex();
    const handoff = new AbortController();
    if (form) active.signal.addEventListener("abort", () => { if (!sent) handoff.abort(); });
    const owner = form ? { ...active.local, signal: AbortSignal.any([active.local.signal, handoff.signal]) } : active.local;
    let placement: LibraryReviewSelection | undefined;
    const checks = locate && {
      async confirm() {
        const saved = savedLibraryReviewSelection(await locate.read());
        if (!sent) placement = saved;
        return !!saved;
      },
      reattach: locate.reattach,
    };
    const receiver = doc[pending]?.(hello.data.hello, challenge, expected, owner, target, checks);
    requireValid(receiver && receiver.tab === tab);
    if (locate) receiver.signal.addEventListener("abort", locate.closed, { once: true });
    active.bind({
      tab, signal: receiver.signal,
      live: () => at(tab, library, doc) && tab.opener === window && receiver.live(),
    });
    const channel = new MessageChannel();
    port = channel.port1;
    tab.postMessage({ type: "dearbuild.library.v1", challenge }, origin, [channel.port2]);
    port.start();
    if (form) {
      const ack = await message(port, active.signal);
      active.verify();
      requireValid(!ack.ports.length && ack.data === challenge);
      form.transfer(port);
    }
    const { data, ports } = await message(port, active.signal);
    active.verify();
    const documentBound = data?.commitment !== undefined;
    requireValid(!ports.length && (!form || documentBound));
    const issueProof = documentBound ? data.commitment : data?.proof;
    requireValid(data?.challenge === challenge && data.tenant === expected.location &&
      (!documentBound || data.proof === undefined) && typeof issueProof === "string" && proofFormat.test(issueProof));
    const selector = await navigator.locks.request("dearbuild.review.issue.v1", { signal: active.signal }, async () => {
      active.verify();
      const mode = form ? "reserved" : documentBound ? "document" : "session";
      return post("issue", expected.location, issueProof, active.signal, mode);
    });
    active.verify();
    form?.issued?.();
    port.postMessage(selector);
    if (locate) {
      // The exact receiver acknowledges only after Exchange, fresh owner
      // history, document authorization and Check. No fallback or replay.
      const ack = await message(port, active.signal);
      active.verify();
      requireValid(!ack.ports.length && ack.data === "checked" && placement);
      port.postMessage(placement);
      placement = undefined;
    }
    sent = true;
    return true;
  } catch {
    port?.postMessage(null);
    return false;
  } finally {
    clearHint?.();
    port?.close();
    life?.stop();
  }
}

type Ready = (review: LibraryReview, signal: AbortSignal) => void;

/** Only the intended Library host receives the capability. Unmount immediately on abort.
 * During suspension, preserve the draft and disable actions. Resume never authorizes a write. */
export function receiveLibraryReview(host: ReviewHost,
  ready: Ready,
  suspensionChanged?: (suspended: boolean) => void): Promise<void> {
  return receive(host, { mode: "session", ready }, suspensionChanged);
}

/** Only for the original reserved POST render. Pin the saved-source view in host.current()/signal. */
export function receiveReservedLibraryReview(host: ReviewHost, renderId: string,
  ready: Ready,
  suspensionChanged?: (suspended: boolean) => void): Promise<void> {
  return receive(host, { mode: "reserved", notes: false, ready, renderId }, suspensionChanged);
}

type PlacementReady = (review: LibraryReview, access: AbortSignal, selection: LibraryReviewSelection,
  checks: PlacementChecks & { current(): boolean }) => void;

/** Distinct from capture. Never expose a save binding to a placement receiver. */
export function receiveReservedLibraryPlacement(host: ReviewHost, renderId: string,
  checkDocument: () => Promise<boolean>, stop: () => void, ready: PlacementReady, pause: (value: boolean) => void) {
  return receive(host, { mode: "reserved", renderId, checkDocument, stop, ready }, pause);
}

type NotesReady = (review: LibraryReview, signal: AbortSignal, bindSave: BindLibraryReviewSave) => void;

/** Opt in only on the original verified reserved render. Collect owns the reference.
 * The save binding belongs to this receiver and expires with its access signal. */
export function receiveReservedLibraryReviewWithNotes(host: ReviewHost, renderId: string,
  ready: NotesReady, suspensionChanged?: (suspended: boolean) => void): Promise<void> {
  return receive(host, { mode: "reserved", notes: "observer", ready, renderId }, suspensionChanged);
}

/** Explicit pilot opt-in for the original reserved POST only. The server must
 * select reporting independently, before Begin. Never retry in another mode. */
export function receiveReportedLibraryReviewWithNotes(host: ReviewHost, renderId: string,
  ready: NotesReady, suspensionChanged?: (suspended: boolean) => void): Promise<void> {
  return receive(host, { mode: "reserved", notes: "reported", ready, renderId }, suspensionChanged);
}

/** Transfer the original document reference once and discard the caller's copy immediately.
 * A missing reference disables reception. Bind once per editor and withdraw stale captures permanently. */
export function receiveLibraryReviewWithNotes(host: ReviewHost, ready: NotesReady,
  suspensionChanged?: (suspended: boolean) => void, reference?: string): Promise<void> {
  return receive(host, { mode: "document", ready }, suspensionChanged, reference);
}

type Reception = { mode: "session"; ready: Ready } | { mode: "document"; ready: NotesReady } |
  { mode: "reserved"; checkDocument(): Promise<boolean>; stop(): void; ready: PlacementReady; renderId: string } |
  { mode: "reserved"; notes: false; ready: Ready; renderId: string } |
  { mode: "reserved"; notes: "observer" | "reported"; ready: NotesReady; renderId: string };

async function receive(host: ReviewHost, reception: Reception,
  suspensionChanged?: (suspended: boolean) => void, reference?: string): Promise<void> {
  const { mode } = reception;
  const reserved = mode === "reserved";
  const doc: Waiting = document;
  let life: ReturnType<typeof lifetime> | undefined;
  let port: MessagePort | undefined;
  let proof = "", selector = "";
  try {
    const owner: Window | null = window.opener;
    requireValid(owner && owner !== window && freshLibrary(window, doc, owner));
    const ownerDoc = owner.document;
    requireValid(at(owner, launcher, ownerDoc) && !doc[pending] && !attempted.has(doc));
    attempted.add(doc);
    if (reserved) requireValid(typeof reception.renderId === "string" && selectorFormat.test(reception.renderId));
    if (mode === "document") requireValid(typeof reference === "string" && proofFormat.test(reference));
    const expected = identity(host);
    const reported = "notes" in reception && reception.notes === "reported";
    const local = context(host, library, expected, owner);
    const active = lifetime(reported ? { ...local, live: () => doc.visibilityState === "visible" && local.live() } : local,
      suspensionChanged);
    life = active;
    if (reported) doc.addEventListener("visibilitychange", active.stop, { signal: active.signal });
    active.verify();
    const hello = randomHex();
    let challenge = "";
    let placement: PlacementChecks | undefined;
    doc[pending] = (nonce, value, context, peer, target, locate) => {
      requireValid(("checkDocument" in reception) === !!locate);
      requireValid(reserved ? target && target === window.name : target === undefined);
      requireValid(peer.tab === owner && nonce === hello && !challenge && same(host, context) && at(owner, launcher, ownerDoc));
      placement = locate;
      if (reserved) window.name = "";
      challenge = value;
      active.bind({
        tab: owner, signal: peer.signal, changes: peer.changes,
        live: () => at(owner, launcher, ownerDoc) && peer.live(),
      });
      return { tab: window, signal: active.signal, live: () => {
        active.verify();
        return true;
      } };
    };
    active.signal.addEventListener("abort", () => {
      delete doc[pending];
      proof = selector = "";
      reference = undefined;
    });
    owner.postMessage({ type: "dearbuild.library.v1", hello }, origin);
    const reply = await message(window, active.signal, owner);
    delete doc[pending];
    active.verify();
    requireValid(challenge && reply.data.challenge === challenge && reply.ports.length === 1);
    port = reply.ports[0];
    if (reserved) {
      port.start();
      port.postMessage(challenge);
      const delivery = await message(port, active.signal);
      active.verify();
      reference = await collect(active, expected.location, reception.renderId, delivery);
      active.verify();
    }
    proof = randomHex();
    if (mode !== "session") {
      requireValid(reference);
      const hash = await digest("dearbuild.review.document.v1:" + reference + ":" + proof);
      active.verify();
      port.postMessage({ challenge, commitment: hash, tenant: expected.location });
    } else {
      port.postMessage({ challenge, proof, tenant: expected.location });
    }
    port.start();
    const result = await message(port, active.signal);
    if (!placement) port.close();
    active.verify();
    requireValid(!result.ports.length && typeof result.data === "string" &&
      (reserved ? reservedSelector : selectorFormat).test(result.data));
    selector = result.data;
    const expires = Date.now() + 600_000, elapsed = performance.now() + 600_000;
    const exchange = post("exchange", expected.location, proof, active.signal, mode, selector, reference);
    reference = undefined;
    await exchange;
    active.verify();
    await post("check", expected.location, proof, active.signal, mode, selector);
    active.verify();
    if (!placement) active.expireAt(expires, elapsed);
    async function check(caller?: AbortSignal) {
      const generation = active.currentGeneration();
      if (generation === null || caller?.aborted) return false;
      try {
        const signals = [active.signal, AbortSignal.timeout(timeout)];
        if (caller) signals.push(caller);
        const signal = AbortSignal.any(signals);
        await post("check", expected.location, proof, signal, mode, selector);
        // A denial is terminal even across a pause. Discard an old success
        // even if both hosts have already matched again.
        return active.currentGeneration() === generation;
      } catch {
        if (!caller?.aborted) active.stop();
        return false;
      }
    }
    const review = Object.freeze({
      check: () => check(),
      async end() {
        try {
          active.verify();
          const result = post("end", expected.location, proof, AbortSignal.timeout(timeout), mode, selector);
          active.stop();
          await result;
          return true;
        } catch { active.stop(); return false; }
      },
    });
    if ("checkDocument" in reception) {
      // A pending owner read stays under the page denial boundary. Dispose
      // the Library evidence immediately even if that read never returns.
      active.signal.addEventListener("abort", reception.stop, { once: true });
      requireValid(placement && await placement.confirm());
      active.verify();
      requireValid(await reception.checkDocument());
      active.verify();
      requireValid(await check());
      active.verify();
      port.postMessage("checked");
      const delivery = await message(port, active.signal);
      port.close();
      active.verify();
      const selection = savedLibraryReviewSelection(delivery.data);
      requireValid(!delivery.ports.length && selection);
      active.expireAt(expires, elapsed);
      reception.ready(review, active.signal, selection, {
        ...placement, current: () => active.currentGeneration() !== null,
      });
    } else if (mode === "document" || (mode === "reserved" && reception.notes)) {
      reception.ready(review, active.signal, bindEditor(active, reserved, check,
        (body, signal, report) => request("note", expected.location, proof, signal, selector, body, undefined, report),
        reported ? async body => {
          requireValid(reservedSelector.test(selector));
          const prefix = "library-save-v1:";
          return prefix + await digest(prefix + selector + ":" + body);
        } : undefined));
    } else {
      reception.ready(review, active.signal);
    }
  } catch {
    life?.stop();
  } finally {
    reference = undefined;
    port?.close();
  }
}
