import { useRef, useState, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormButton, FormScope } from "../../components/form";
import { LibraryReviewEditor } from "../../components/dearbuild/library-review-editor";
import type { LibraryReviewSelection, PreparedLibraryReviewNote } from "../../lib/build/review-note";

type Editor = ComponentProps<typeof LibraryReviewEditor>;
type Draft = NonNullable<Editor["initialDraft"]>;
type Target = "page" | "region" | "header" | "empty" | "search" | "invalid";
type Attempt = {
  note: PreparedLibraryReviewNote;
  signal: AbortSignal;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

const page = { routeTemplate: "/studio/library", viewportClass: "wide" } as const;
const elementKeys = {
  header: "studio.library.add-source",
  empty: "studio.library.add-source-empty",
  search: "studio.library.search",
} as const;

function selection(target: Target): LibraryReviewSelection {
  if (target === "page") return { kind: "page", ...page };
  if (target === "invalid") return Object.assign(selection("header"), { label: "Private injected title" });
  if (target === "region") {
    return { kind: "region", ...page, frame: "library-root-v1", bounds: { left: 20, top: 30, right: 250, bottom: 500 } };
  }
  return { kind: "element", placement: { ...page, key: elementKeys[target], version: 1, position: { x: 0.1234, y: 0.75 } } };
}

const attempts: Attempt[] = [];
const receipts: unknown[] = [];
const reattachments: Draft[] = [];
let exits = 0;
let access = new AbortController();
const save: Editor["save"] = (note, signal) => new Promise((resolve, reject) => {
  attempts.push({ note, signal, resolve, reject });
});

function capture(target: Target) { return { selection: selection(target) }; }

let controls: {
  start: (target: Target, draft?: Draft) => void;
  change: (target: Target | null | "original") => void;
  unmount: () => void;
};

function Fixture() {
  const button = useRef<HTMLButtonElement>(null);
  const original = useRef<Editor["capture"]>(null);
  const [current, setCurrent] = useState<Editor["capture"]>(null);
  const [instance, setInstance] = useState<{ key: number; initialDraft?: Draft } | null>(null);
  const key = useRef(0);

  controls = {
    start(target, draft) {
      original.current = capture(target);
      setCurrent(original.current);
      setInstance({ key: key.current++, initialDraft: draft });
    },
    change(target) {
      setCurrent(target === "original" ? original.current : target === null ? null : capture(target));
    },
    unmount() { setInstance(null); },
  };

  return <FormScope theme={innerWidth <= 390 ? "dark" : "light"} reduceMotion>
    <FormButton ref={button} onClick={() => controls.start("header")}>Leave a comment</FormButton>
    <p>Private fixture title and private fixture record</p>
    {instance && <LibraryReviewEditor key={instance.key} capture={current} initialDraft={instance.initialDraft}
      access={access.signal} returnFocus={button} save={save}
      onSaved={receipt => receipts.push(receipt)}
      onExit={() => { exits++; controls.unmount(); }}
      onReattach={draft => { reattachments.push(draft); controls.unmount(); }} />}
  </FormScope>;
}

const root = createRoot(document.getElementById("fixture")!);
flushSync(() => root.render(<Fixture />));

const fixture = {
  start: (target: Target, draft?: Draft) => flushSync(() => controls.start(target, draft)),
  change: (target: Target | null | "original") => flushSync(() => controls.change(target)),
  unmount: () => flushSync(() => controls.unmount()),
  revoke: () => flushSync(() => access.abort()),
  renew: () => { access = new AbortController(); },
  resolve: (index: number, value: unknown) => attempts[index].resolve(value),
  reject: (index: number) => attempts[index].reject(new Error("Private transport diagnostics")),
  paste: (selector: string, value: string) => {
    const field = document.querySelector<HTMLTextAreaElement>(selector)!;
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", value);
    return field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
  },
  snapshot: () => ({
    attempts: attempts.map(({ note, signal }) => ({ ...note, frozen: Object.isFrozen(note), aborted: signal.aborted })),
    receipts, exits, reattachments,
  }),
};

declare global { interface Window { reviewEditor: typeof fixture } }
window.reviewEditor = fixture;
