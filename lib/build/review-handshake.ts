// Browser only. No installation on import. The two hosts supply live, trusted
// identity from their own app state. Never derive it from a message or the DOM.
type Identity = Readonly<{ account: string; session: string; location: string }>;
export type ReviewHost = {
  current(): Identity | null;
  /** Abort on any change (including a change back), logout or host disposal. */
  signal: AbortSignal;
  /** Only for a previously matched host. Emit change synchronously on both edges. */
  revalidation?: Readonly<{ pending(): boolean; changes: EventTarget }>;
};
export type LibraryReview = Readonly<{ check(): Promise<boolean>; end(): Promise<boolean> }>;

const origin = "https://estio.co";
const launcher = origin + "/dearbuild";
const library = origin + "/studio/library";
const endpoint = origin + "/api/build/review";
const launchHeader = "X-DearBuild-Review-Launch";
const timeout = 15_000;
const proofFormat = /^[a-f0-9]{64}$/;
const selectorFormat = /^[a-f0-9]{32}$/;

function requireValid(value: unknown): asserts value {
  if (!value) throw new Error("Review unavailable");
}

function randomHex() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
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
const attempted = new WeakSet<Document>();
const pending = Symbol.for("estio.dearbuild.library.pending.v1");
// null means a known recheck. An unexplained null identity still fails closed.
type Peer = { tab: Window; live(): boolean | null; signal: AbortSignal; changes?: EventTarget };
type Waiting = Document & {
  [pending]?: (hello: string, challenge: string, expected: Identity, owner: Peer) => Peer;
};

function context(host: ReviewHost, url: string, expected: Identity, owner?: Window): Peer {
  const doc = document;
  return {
    tab: window, signal: host.signal, changes: host.revalidation?.changes,
    live: () => at(window, url, doc) && (!owner || window.opener === owner) && !host.signal.aborted &&
      (host.revalidation?.pending() ? null : same(host, expected)),
  };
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
  function watch({ tab, signal: changed, changes }: Peer) {
    changed.addEventListener("abort", stop, { signal });
    changes?.addEventListener("change", currentGeneration, { signal });
    for (const event of ["pagehide", "popstate", "hashchange"]) tab.addEventListener(event, stop, { signal });
    const navigation = (tab as Window & { navigation?: EventTarget }).navigation;
    if (!navigation) stop();
    navigation?.addEventListener("navigate", stop, { signal });
    navigation?.addEventListener("currententrychange", stop, { signal });
  }
  watch(local);
  return {
    local, verify, currentGeneration, stop, signal,
    bind(other: Peer) {
      peer = other;
      watch(other);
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

async function post(action: "issue" | "exchange" | "check" | "end", tenant: string, proof: string,
  signal: AbortSignal, launch?: string) {
  const headers = new Headers({
    "Content-Type": "application/json", "X-Studio-Tenant": tenant,
    "X-DearBuild-Review-Action": action, "X-DearBuild-Review-Proof": proof,
  });
  if (launch) headers.set(launchHeader, launch);
  const response = await fetch(endpoint, {
    method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error",
    referrerPolicy: "same-origin", cache: "no-store", headers, signal,
    body: '{"routeTemplate":"/studio/library"}',
  });
  const selector = response.headers.get(launchHeader);
  requireValid(response.url === endpoint && !response.redirected && response.status === 204 &&
    (await response.arrayBuffer()).byteLength === 0);
  signal.throwIfAborted();
  if (action === "issue") {
    requireValid(selector && selectorFormat.test(selector));
    return selector;
  }
  requireValid(selector === null);
}

function freshLibrary(tab: Window, doc: Document, owner: Window) {
  const [entry] = tab.performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return at(tab, library, doc) && tab.opener === owner && doc.referrer === launcher && tab.history.length === 1 &&
    entry?.name === library && entry.type === "navigate" && entry.redirectCount === 0;
}

/** Call synchronously from the Review button's native click. True means only selector delivery was attempted. */
export async function launchLibraryReview(click: MouseEvent, host: ReviewHost): Promise<boolean> {
  let life: ReturnType<typeof lifetime> | undefined;
  let port: MessagePort | undefined;
  try {
    requireValid(click instanceof MouseEvent && click.isTrusted && click.type === "click" && click.eventPhase !== 0 &&
      click.target instanceof Element && click.target.ownerDocument === document && navigator.userActivation.isActive &&
      navigator.locks && at(window, launcher, document));
    const expected = identity(host);
    const active = lifetime(context(host, launcher, expected));
    life = active;
    active.verify();
    const tab = window.open(library, "_blank");
    requireValid(tab && tab !== window);
    const hello = await message(window, active.signal, tab);
    active.verify();
    const doc: Waiting = tab.document;
    requireValid(freshLibrary(tab, doc, window) && hello.ports.length === 0 &&
      typeof hello.data.hello === "string" && proofFormat.test(hello.data.hello));
    const challenge = randomHex();
    const receiver = doc[pending]?.(hello.data.hello, challenge, expected, active.local);
    requireValid(receiver && receiver.tab === tab);
    active.bind({
      tab, signal: receiver.signal,
      live: () => at(tab, library, doc) && tab.opener === window && receiver.live(),
    });
    const channel = new MessageChannel();
    port = channel.port1;
    tab.postMessage({ type: "dearbuild.library.v1", challenge }, origin, [channel.port2]);
    port.start();
    const { data } = await message(port, active.signal);
    active.verify();
    requireValid(data?.challenge === challenge && data.tenant === expected.location &&
      typeof data.proof === "string" && proofFormat.test(data.proof));
    const selector = await navigator.locks.request("dearbuild.review.issue.v1", { signal: active.signal }, async () => {
      active.verify();
      return post("issue", expected.location, data.proof, active.signal);
    });
    active.verify();
    port.postMessage(selector);
    return true;
  } catch {
    port?.postMessage(null);
    return false;
  } finally {
    port?.close();
    life?.stop();
  }
}

/** Only the intended Library host receives the capability. Unmount immediately on abort.
 * During suspension, preserve the draft and disable actions. Resume never authorizes a write. */
export async function receiveLibraryReview(host: ReviewHost,
  ready: (review: LibraryReview, signal: AbortSignal) => void,
  suspensionChanged?: (suspended: boolean) => void): Promise<void> {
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
    const expected = identity(host);
    const active = lifetime(context(host, library, expected, owner), suspensionChanged);
    life = active;
    active.verify();
    const hello = randomHex();
    let challenge = "";
    doc[pending] = (nonce, value, context, peer) => {
      requireValid(peer.tab === owner && nonce === hello && !challenge && same(host, context) && at(owner, launcher, ownerDoc));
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
    });
    owner.postMessage({ type: "dearbuild.library.v1", hello }, origin);
    const reply = await message(window, active.signal, owner);
    delete doc[pending];
    active.verify();
    requireValid(challenge && reply.data.challenge === challenge && reply.ports.length === 1);
    port = reply.ports[0];
    proof = randomHex();
    port.postMessage({ challenge, proof, tenant: expected.location });
    port.start();
    const result = await message(port, active.signal);
    port.close();
    active.verify();
    requireValid(typeof result.data === "string" && selectorFormat.test(result.data));
    selector = result.data;
    const expires = Date.now() + 600_000, elapsed = performance.now() + 600_000;
    await post("exchange", expected.location, proof, active.signal, selector);
    active.verify();
    await post("check", expected.location, proof, active.signal, selector);
    active.verify();
    active.expireAt(expires, elapsed);
    ready(Object.freeze({
      async check() {
        const generation = active.currentGeneration();
        if (generation === null) return false;
        try {
          await post("check", expected.location, proof, AbortSignal.any([active.signal, AbortSignal.timeout(timeout)]), selector);
          // A denial is terminal even across a pause. Discard an old success
          // even if both hosts have already matched again.
          return active.currentGeneration() === generation;
        } catch { active.stop(); return false; }
      },
      async end() {
        try {
          active.verify();
          const result = post("end", expected.location, proof, AbortSignal.timeout(timeout), selector);
          active.stop();
          await result;
          return true;
        } catch { active.stop(); return false; }
      },
    }), active.signal);
  } catch {
    life?.stop();
  } finally {
    port?.close();
  }
}
