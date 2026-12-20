import { useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { LibraryReviewEditor } from "../../components/dearbuild/library-review-editor";
import { FormScope } from "../../components/form";
import { useReviewHost } from "../../lib/build/review-host-signals";
import { launchLibraryReview, receiveLibraryReviewWithNotes } from "../../lib/build/review-handshake";
import { prepareLibraryReviewNote, type LibraryReviewSelection } from "../../lib/build/review-note";

import { mountSelection } from "./selection-transport.test.fixture";

// Only the intercepted Library response supplies this lexical binding.
declare let initialReference: string | undefined;
function takeReference() {
  const value = initialReference;
  initialReference = undefined;
  return value;
}

const hint = { account: "clerk", session: "private-session", location: "private-location" };
const user = { id: hint.account };
const clerk = {
  status: "ready", loaded: true, isSignedIn: true, user,
  session: { id: hint.session, user, status: "active", actor: null, expireAt: new Date(Date.now() + 3600000) },
  on() {}, off() {}, addListener() { return () => {}; },
};
const auth = { userId: user.id, sessionId: hint.session, isLoaded: true, isSignedIn: true, actor: null };
const state = {
  auth, clerk, finished: false, stopped: false, private: true, suspensions: [] as boolean[],
  ready: false, saved: [] as unknown[], aborted: 0, attempts: 0, documentChecks: 0,
  end: async () => false, unmount: () => {}, withdraw: () => {},
  probe: async () => false,
};
declare global { interface Window { delivery: typeof state } }
window.delivery = state;

const send = window.fetch;
window.fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  const action = headers.get("x-dearbuild-review-action");
  if (action) {
    const expected = ["content-type", "x-dearbuild-review-action", "x-dearbuild-review-proof", "x-studio-tenant"];
    if (action !== "issue") expected.push("x-dearbuild-review-launch");
    if (action === "exchange") expected.push("x-dearbuild-review-document");
    state.private &&= input === "https://estio.co/api/build/review" && init?.method === "POST" &&
      init.mode === "same-origin" && init.credentials === "same-origin" && init.cache === "no-store" &&
      init.referrerPolicy === "same-origin" && init.redirect === "error" && typeof init.body === "string" &&
      [...headers.keys()].sort().join() === expected.sort().join() &&
      init.signal instanceof AbortSignal && initialReference === undefined;
    if (action === "note") init?.signal?.addEventListener("abort", () => { state.aborted++; });
  }
  return send(input, init);
};

function Launcher() {
  const host = useReviewHost({ hint, path: "/dearbuild" });
  return <button disabled={!host} onClick={event => {
    if (host) void launchLibraryReview(event.nativeEvent, host);
  }}>Review</button>;
}

const selection: LibraryReviewSelection = { kind: "element", placement: {
  key: "studio.library.add-source", version: 1, position: { x: 0.125, y: 0.75 },
  routeTemplate: "/studio/library", viewportClass: "wide",
} };

function Library() {
  const host = useReviewHost({ hint, path: "/studio/library", renderedLocationId: hint.location });
  const attempted = useRef(false);
  const focus = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!host?.current() || attempted.current) return;
    attempted.current = true;
    let pause: ((value: boolean) => void) | undefined;
    void receiveLibraryReviewWithNotes(host, (review, access, bindSave) => {
      access.addEventListener("abort", () => { state.stopped = true; });
      state.end = review.end;
      if (document.body.hasAttribute("data-select")) {
        pause = mountSelection(review, access, bindSave, focus);
        state.ready = true;
        return;
      }
      const capture = { selection };
      let current: typeof capture | null = capture;
      state.withdraw = () => { current = null; };
      const save = bindSave(capture, () => current);
      const editor = createRoot(document.querySelector("aside")!);
      state.unmount = () => editor.unmount();
      state.probe = async () => {
        const note = prepareLibraryReviewNote({ selection, comment: "probe" })!;
        const other = prepareLibraryReviewNote({ comment: "probe",
          selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })!;
        for (const invalid of [other, { ...note, eventId: other.eventId },
          { ...note, body: note.body + " " }, { ...note, body: note.body + "📝".repeat(17000) },
          { ...note, body: '{"comment":"extra",' + note.body.slice(1) }]) {
          if (await save(Object.freeze(invalid), new AbortController().signal)) return false;
        }
        return !await save(note, AbortSignal.abort());
      };
      editor.render(<FormScope theme="light" reduceMotion>
        <LibraryReviewEditor capture={capture} access={access} returnFocus={focus}
          save={(note, signal) => { state.attempts++; return save(note, signal); }}
          onSaved={receipt => state.saved.push(receipt)} onExit={() => void review.end()} onReattach={() => {}} />
      </FormScope>);
      state.ready = true;
    }, suspended => {
      pause?.(suspended);
      state.suspensions.push(suspended);
    }, takeReference()).finally(() => { state.finished = true; });
  }, [host]);
  return <button ref={focus}>Library</button>;
}

const application = document.createElement("div");
application.id = "application";
const owner = document.createElement("div");
application.append(owner, document.getElementById("library")!);
document.body.prepend(application);
createRoot(owner).render(location.pathname === "/dearbuild" ? <Launcher /> : <Library />);
