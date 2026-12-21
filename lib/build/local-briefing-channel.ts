import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { differences } from "./library-check-api";
import { readWithLibraryCheck } from "./library-owner-check-api";
import type { Duplex } from "node:stream";
import { ownerBriefingPreview } from "./briefing-preview-api";
import { briefingLimits } from "./briefing-query";

export type BriefingExtras = { sample?: boolean; work?: boolean };
export type Phase = "startup" | "before-edit";
export const readWindowMs = 5_000;
export const receipt = (frame: string) => createHash("sha256").update(frame).digest("hex");

export function check(value: unknown): asserts value {
  if (!value) throw new Error("Briefing paused");
}

// Reuse the strict projection checks. The agent block additionally carries
// the pilot project on BOTH citations. Parse a copy, deliver the exact bytes.
export function checkBlock(block: string, extras: BriefingExtras = {}) {
  check(Buffer.byteLength(block) <= briefingLimits.evidenceBytes);
  const lines = block.split("\n");
  check(lines.at(-3) === "<dearbuild-evidence>" && lines.at(-1) === "</dearbuild-evidence>");
  const data = JSON.parse(lines.at(-2)!, (key, value) => {
    if (key !== "citation" && key !== "feedbackCitation") return value;
    const { projectId, ...citation } = value;
    check(projectId === "estio-pilot");
    return citation;
  });
  check(!("limits" in data));
  const workStatus = extras.work ? "verified" : "unknown";
  if (extras.sample) {
    const { release, differences: reported, ...base } = data;
    const { guidance, check: sample } = readWithLibraryCheck(ownerBriefingPreview, {
      guidance: { ...base, release: { status: "unknown" }, limits: briefingLimits },
      sample: { feature: base.subject.id, revision: base.subject.revision, check: release },
    });
    check(guidance.status === "found" && guidance.openWork.status === workStatus);
    check(sample && same(reported, differences(sample)));
    return;
  }
  const result = ownerBriefingPreview.parse({ ...data, limits: briefingLimits });
  check(result.status === "found" && result.openWork.status === workStatus);
}

export function decodeBlock(request: string, frame: string, extras: BriefingExtras = {}) {
  check(frame.startsWith(request + " "));
  const encoded = frame.slice(request.length + 1);
  const bytes = Buffer.from(encoded, "base64");
  check(bytes.toString("base64") === encoded);
  const block = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  checkBlock(block, extras);
  return block;
}

// Private, lockstep ASCII frames. A partial, unsolicited or pipelined frame
// cannot become the next request. Never pass parser errors to the other end.
export function frames(pipe: Duplex, limit: number, onClose?: () => void) {
  let pending: ((line: string) => void) | undefined;
  let partial = "";
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    partial = "";
    pipe.off("data", receive);
    pipe.destroy();
    pending?.("");
    pending = undefined;
    onClose?.();
  }
  function arm() {
    clearTimeout(timer);
    timer = setTimeout(close, readWindowMs);
  }
  function receive(chunk: Buffer) {
    if (!pending || !Buffer.isBuffer(chunk) || partial.length + chunk.length > limit) return close();
    if (!timer) arm();
    partial += chunk.toString("latin1");
    if (!partial.endsWith("\n")) {
      if (/[^ -~]/.test(partial)) close();
      return;
    }
    const line = partial.slice(0, -1);
    if (!line || /[^ -~]/.test(line)) return close();
    partial = "";
    const resolve = pending;
    pending = undefined;
    clearTimeout(timer);
    timer = undefined;
    resolve(line);
  }
  pipe.once("error", close).once("end", close).once("close", close).on("data", receive);
  return {
    close,
    read(idle = false) {
      check(!closed && !pending);
      if (!idle) arm();
      return new Promise<string>(resolve => { pending = resolve; });
    },
    send(line: string) {
      check(!closed && pipe.writable && !pipe.destroyed);
      pipe.write(line + "\n");
    },
  };
}

export type BriefingRun = {
  // Synchronously compare the reserved run and install the evidence in its
  // input. Never enqueue to a thread by name or fall back to a later run.
  acceptIfCurrent(phase: Phase, block: string): boolean;
  pause(): void;
};

// Harness side. Keep this hook and its inherited descriptor outside the model
// and its tools. No database or server dependency belongs in this module.
export function localBriefingHook(pipe: Duplex, current: () => BriefingRun | undefined) {
  let run: BriefingRun | undefined;
  const channel = frames(pipe, 11_100, () => {
    try { run?.pause(); } catch { /* The pipe stays closed. Never relay hook errors. */ }
  });
  try { run = current(); } catch { channel.close(); }
  if (!run) channel.close();
  let sequence = 0;
  let busy = false;
  async function readContext(phase: Phase) {
    try {
      check(run && current() === run && !busy && phase === (sequence ? "before-edit" : "startup"));
      busy = true;
      const request = `read-context ${phase} ${++sequence} ${randomBytes(16).toString("hex")}`;
      const deadline = Date.now() + readWindowMs;
      channel.send(request);
      const frame = await channel.read();
      const block = decodeBlock(request, frame);
      const digest = receipt(frame);
      check(current() === run && Date.now() < deadline);
      channel.send("ready " + digest);
      // A receipt covers the exact bytes, phase, sequence and fresh challenge.
      // The private parent rechecks authorization before releasing this frame.
      check(await channel.read() === "apply " + digest);
      check(current() === run && !pipe.destroyed && Date.now() < deadline);
      check(run.acceptIfCurrent(phase, block) === true);
      busy = false;
      return "delivered" as const;
    } catch {
      channel.close();
      return "paused" as const;
    }
  }
  return { readContext, close: channel.close };
}
