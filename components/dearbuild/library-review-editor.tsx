"use client";

import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Field, FormButton, FormDialog } from "@/components/form";
import type { LibraryPinPlacement } from "@/lib/build/library-pin-resolution";
import {
  isLibraryReviewProse, libraryReviewProseLimit, normalizeLibraryReviewSelection, prepareLibraryReviewNote,
  type LibraryReviewSelection, type PreparedLibraryReviewNote,
} from "@/lib/build/review-note";

type Draft = Readonly<{ comment: string; goal: string }>;
type Receipt = Readonly<{ eventId: string; recordedAt: string }>;
type Capture = Readonly<{ selection: LibraryReviewSelection }>;

type EditorProps = {
  /** Keep one object for the original capture. Replace it or pass null when that capture becomes stale. */
  capture: Capture | null;
  /** Trusted caller mode for the original selection. A change invalidates this binding. */
  selectionSource?: "reviewer-reported";
  /** Abort on access loss. Mount a new editor for a new authorization. */
  access: AbortSignal;
  /** A host check pauses editing and interrupts a pending save without discarding its bytes. */
  suspended?: boolean;
  /** Block actions synchronously, including before a host pause renders. */
  canAct?: () => boolean;
  /** Check the live target at submission and receipt time, including before the next render. */
  isCurrent?: () => boolean;
  initialDraft?: Draft;
  returnFocus: RefObject<HTMLElement | null>;
  save: (note: PreparedLibraryReviewNote, signal: AbortSignal, click?: MouseEvent) => Promise<unknown>;
  onSaved: (receipt: Receipt) => void;
  onExit: () => void;
  onReattach: (draft: Draft) => void;
};

const emptyDraft: Draft = { comment: "", goal: "" };
const displayLimit = libraryReviewProseLimit.toLocaleString("en-US");
const elementLabels: Record<LibraryPinPlacement["key"], string> = {
  "studio.library.add-source": "Add source in the Library header",
  "studio.library.add-source-empty": "Add first source in the empty Library",
  "studio.library.search": "Library search button",
};

function targetLabel(selection: LibraryReviewSelection) {
  if (selection.kind === "page") return "Library page";
  if (selection.kind === "region") return "Selected area in the Library";
  return elementLabels[selection.placement.key];
}

function readReceipt(input: unknown, eventId: string): Receipt | undefined {
  if (!input || typeof input !== "object" || Reflect.ownKeys(input).length !== 2) return;
  const id = Object.getOwnPropertyDescriptor(input, "eventId")?.value;
  const timestamp = Object.getOwnPropertyDescriptor(input, "recordedAt")?.value;
  if (id !== eventId || typeof timestamp !== "string" || timestamp.length !== 24) return;
  const time = Date.parse(timestamp);
  if (Number.isFinite(time) && new Date(time).toISOString() === timestamp) {
    return Object.freeze({ eventId, recordedAt: timestamp });
  }
}

function proseError(value: string, field: keyof Draft) {
  if (field === "goal" && value === "") return;
  if (value.length > libraryReviewProseLimit) return `Shorten this to ${displayLimit} characters or fewer.`;
  if (!value.trim()) return field === "comment" ? "Enter a comment." : "Enter a goal or clear this field.";
  if (!isLibraryReviewProse(value)) return "Remove unsupported characters.";
}

const textareaText = (text: string) => text.replace(/\r\n?/g, "\n");

function originalOffset(text: string, offset: number) {
  let index = 0;
  for (let cursor = 0; cursor < offset; cursor++) {
    if (text[index] === "\r" && text[index + 1] === "\n") index++;
    index++;
  }
  return index;
}

function replaceDraftText(original: string, start: number, end: number, insert: string) {
  return original.slice(0, originalOffset(original, start)) + insert + original.slice(originalOffset(original, end));
}

/** The textarea displays LF. Keep the original line endings in the untouched spans. */
function applyTextareaEdit(original: string, next: string, caret: number, range: EditRange | null) {
  const prior = textareaText(original);
  if (prior === next) return original;
  if (range) {
    let { start, end } = range;
    if (range.type.startsWith("delete") && start === end) {
      start = Math.min(start, caret);
      end = start + prior.length - next.length;
    }
    const insertEnd = next.length - (prior.length - end);
    if (insertEnd >= start && next.slice(0, start) === prior.slice(0, start) &&
        next.slice(insertEnd) === prior.slice(end)) {
      return replaceDraftText(original, start, end, next.slice(start, insertEnd));
    }
  }

  let start = 0;
  while (start < Math.min(prior.length, caret) && prior[start] === next[start]) start++;
  let tail = 0;
  while (tail < Math.min(prior.length - start, next.length - caret) &&
      prior[prior.length - tail - 1] === next[next.length - tail - 1]) tail++;
  return replaceDraftText(original, start, prior.length - tail, next.slice(start, next.length - tail));
}

type EditRange = { start: number; end: number; type: string };

function ReviewField({ field, value, error, inputRef, readOnly, onChange }: {
  field: keyof Draft; value: string; error?: string; inputRef: RefObject<HTMLTextAreaElement | null>;
  readOnly: boolean; onChange: (value: string) => void;
}) {
  const id = useId();
  const edit = useRef<EditRange | null>(null);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const markRange = (event: InputEvent) => {
      edit.current = { start: input.selectionStart, end: input.selectionEnd, type: event.inputType };
    };
    input.addEventListener("beforeinput", markRange);
    return () => input.removeEventListener("beforeinput", markRange);
  }, [inputRef]);

  return <Field label={<span id={id}>{field === "comment" ? "Comment" : "Goal (optional)"}</span>}
    hint={<span id={id + "-count"}>{value.length.toLocaleString("en-US")} / {displayLimit} characters</span>}>
    <textarea
      ref={inputRef}
      className="fm-field"
      rows={field === "comment" ? 4 : 2}
      value={textareaText(value)}
      readOnly={readOnly}
      autoComplete="off"
      spellCheck={false}
      aria-labelledby={id}
      aria-describedby={id + "-count" + (error ? " " + id + "-error" : "")}
      aria-invalid={error ? true : undefined}
      aria-required={field === "comment" || undefined}
      onChange={event => {
        const range = edit.current;
        edit.current = null;
        const native = event.nativeEvent;
        onChange(applyTextareaEdit(value, event.currentTarget.value, event.currentTarget.selectionEnd,
          native instanceof InputEvent && range?.type === native.inputType ? range : null));
      }}
      onPaste={event => {
        if (readOnly) return;
        const text = event.clipboardData.getData("text/plain");
        if (!text.includes("\r")) return;
        event.preventDefault();
        const field = event.currentTarget;
        const { selectionStart, selectionEnd } = field;
        field.setRangeText(textareaText(text), selectionStart, selectionEnd, "end");
        onChange(replaceDraftText(value, selectionStart, selectionEnd, text));
      }}
    />
    {error && <span id={id + "-error"} className="fm-note" role="alert">{error}</span>}
  </Field>;
}

type Submission =
  | { kind: "draft" | "saved" }
  | { kind: "saving" | "uncertain"; note: PreparedLibraryReviewNote };

function OpenEditor({ capture, originalCapture, selectionSource, access, suspended, canAct, isCurrent, initialDraft, returnFocus, save, onSaved, onExit, onReattach }:
  EditorProps & { originalCapture: Capture }) {
  const [{ selection, source }] = useState(() => ({
    selection: normalizeLibraryReviewSelection(originalCapture.selection),
    source: selectionSource,
  }));
  const reviewerReported = source === "reviewer-reported";
  const [detached, setDetached] = useState(!selection);
  if (!detached && (capture !== originalCapture || selectionSource !== source)) setDetached(true);

  const [draft, setDraft] = useState<Draft>(() => initialDraft ? { ...initialDraft } : emptyDraft);
  const [submission, setSubmission] = useState<Submission>({ kind: "draft" });
  const [checked, setChecked] = useState(false);
  const [preparationFailed, setPreparationFailed] = useState(false);
  const [exited, setExited] = useState(false);
  const active = useRef<AbortController | null>(null);
  const latest = useRef(submission);
  const leaving = useRef<"exit" | "reattach" | null>(null);
  const comment = useRef<HTMLTextAreaElement>(null);
  const goal = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const guidanceId = useId();
  const statusId = guidanceId + "-status";
  const { kind } = submission;

  function show(next: Submission) {
    latest.current = next;
    setSubmission(next);
  }

  useLayoutEffect(() => {
    const stop = () => {
      active.current?.abort();
      active.current = null;
    };
    access.addEventListener("abort", stop);
    return () => {
      access.removeEventListener("abort", stop);
      stop();
    };
  }, [access]);

  useLayoutEffect(() => {
    if ((detached || suspended) && active.current) {
      active.current.abort();
      active.current = null;
      const current = latest.current;
      if (current.kind === "saving") show({ kind: "uncertain", note: current.note });
    }
    if (detached || suspended || kind !== "draft") status.current?.focus();
    // Hiding the status on resume can return focus to the body before this effect.
    else if (document.activeElement === status.current || document.activeElement === document.body) comment.current?.focus();
  }, [detached, suspended, kind]);

  const commentError = proseError(draft.comment, "comment");
  const goalError = proseError(draft.goal, "goal");

  async function submit(click?: MouseEvent) {
    const current = latest.current;
    if (access.aborted || suspended || detached || !selection || leaving.current ||
        current.kind === "saving" || current.kind === "saved" || (canAct && !canAct())) return;
    if (isCurrent && !isCurrent()) {
      setDetached(true);
      return;
    }
    let note: PreparedLibraryReviewNote | undefined;
    if (current.kind === "uncertain") {
      note = current.note;
    } else {
      setChecked(true);
      if (commentError || goalError) {
        (commentError ? comment : goal).current?.focus();
        return;
      }
      try {
        note = prepareLibraryReviewNote({
          comment: draft.comment,
          ...(draft.goal === "" ? {} : { goal: draft.goal }),
          selection,
        });
      } catch {
        // The browser may be unable to prepare a submission.
      }
      setPreparationFailed(!note);
      if (!note) return;
    }

    const attempt = new AbortController();
    active.current = attempt;
    show({ kind: "saving", note });
    let receipt: Receipt | undefined;
    try {
      const result = await save(note, attempt.signal, click);
      if (active.current !== attempt || access.aborted) return;
      receipt = readReceipt(result, note.eventId);
    } catch {
      // A failure can occur after a write. Keep the original submission for an explicit retry.
    }
    if (active.current !== attempt || access.aborted) return;
    active.current = null;
    if (canAct && !canAct()) {
      show({ kind: "uncertain", note });
      return;
    }
    if (isCurrent && !isCurrent()) {
      setDetached(true);
      show({ kind: "uncertain", note });
      return;
    }
    if (!receipt) {
      show({ kind: "uncertain", note });
      return;
    }

    setDraft(emptyDraft);
    show({ kind: "saved" });
    onSaved(receipt);
  }

  function exit(reattach = false) {
    if (active.current || leaving.current || access.aborted) return;
    if (reattach && (suspended || (canAct && !canAct()))) return;
    leaving.current = reattach ? "reattach" : "exit";
    setDraft(emptyDraft);
    show({ kind: "draft" });
    setExited(true);
    if (reattach) onReattach(draft);
    else onExit();
  }

  if (exited) return null;
  const readOnly = !!suspended || kind !== "draft";
  const showSaveGuidance = reviewerReported && !detached && !suspended && (kind === "draft" || kind === "saving");
  function edit(field: keyof Draft, value: string) {
    if (!readOnly && (!canAct || canAct())) setDraft(current => ({ ...current, [field]: value }));
  }
  let message = "";
  if (kind === "saved") message = "Comment saved.";
  else if (suspended) message = "Checking review access…";
  else if (detached) message = readOnly
    ? "The selection changed. The save could not be confirmed here." + (reviewerReported ? " Check Saved comments." : "")
    : "The selection changed. Choose where to attach your comment.";
  else if (kind === "saving") message = "Saving comment…";
  else if (kind === "uncertain") message = reviewerReported
    ? "Could not confirm the save. Check Saved comments before you try again."
    : "Could not confirm the save. Try again to check the same comment.";

  return <FormDialog open onOpenChange={open => { if (!open) exit(); }} title="Library comment"
    description={selection
      ? <>{targetLabel(selection)}{reviewerReported && <> · <span>Reviewer-reported</span></>}</>
      : "Selection unavailable"} initialFocus={comment}
    onCloseAutoFocus={event => {
      event.preventDefault();
      if (!access.aborted && leaving.current === "exit") returnFocus.current?.focus();
    }}>
    <form className="grid gap-[var(--form-space-3)]" noValidate onSubmit={event => {
      event.preventDefault();
      event.stopPropagation();
      // requestSubmit() can fire a trusted submit without a reviewer action.
      if (!reviewerReported) void submit();
    }}>
      {kind !== "saved" && <>
        <ReviewField field="comment" value={draft.comment} inputRef={comment} readOnly={readOnly}
          error={checked || draft.comment.length > libraryReviewProseLimit ? commentError : undefined}
          onChange={value => edit("comment", value)} />
        <ReviewField field="goal" value={draft.goal} inputRef={goal} readOnly={readOnly}
          error={checked || draft.goal.length > libraryReviewProseLimit ? goalError : undefined}
          onChange={value => edit("goal", value)} />
      </>}
      <p className="fm-meta" id={reviewerReported ? statusId : undefined}
        role="status" ref={status} tabIndex={-1} hidden={!message}>{message}</p>
      {preparationFailed && <p className="fm-note" role="alert">Could not prepare the comment. Check your selection and try again.</p>}
      {showSaveGuidance && <p id={guidanceId} className="fm-meta">
        This selection comes from you. If you close the tab after you press Save, your comment may still be saved.
      </p>}
      <div className="fm-dialog-actions">
        <FormButton onClick={() => exit()} disabled={kind === "saving" && !detached}>
          {kind === "saved" ? "Done" : "Cancel"}
        </FormButton>
        {!suspended && kind !== "saved" && (detached
          ? kind === "draft" && <FormButton variant="primary" onClick={() => exit(true)}>Choose a target</FormButton>
          : <FormButton type="submit" variant="primary" loading={kind === "saving"}
              onClick={reviewerReported ? event => {
                event.preventDefault();
                if (event.isTrusted) void submit(event.nativeEvent);
              } : undefined}
              aria-describedby={reviewerReported ? (kind === "uncertain" ? statusId : guidanceId) : undefined}>
              {kind === "uncertain" ? "Try again" : "Save comment"}
            </FormButton>)}
      </div>
    </form>
  </FormDialog>;
}

/** Mount after a verified selection. Withdrawal of access unmounts all editor state. */
export function LibraryReviewEditor({ access, capture, ...props }: EditorProps) {
  const [originalAccess] = useState(access);
  const [originalCapture] = useState(capture);
  const allowed = useSyncExternalStore(
    notify => {
      originalAccess.addEventListener("abort", notify);
      return () => originalAccess.removeEventListener("abort", notify);
    },
    () => !originalAccess.aborted,
    () => false,
  );
  if (!allowed || access !== originalAccess || !originalCapture) return null;
  return <OpenEditor {...props} access={access} capture={capture} originalCapture={originalCapture} />;
}
