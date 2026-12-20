import type { LibraryDocumentSource } from "../../app/(main)/_review/library-evidence";

// Only the offline, split-module test bundle substitutes this provider.
// Its one-use capability stays in this module and never crosses React.
declare global {
  interface Window {
    sample: {
      checks: number; takes: number; disposed: boolean;
      hold(): void; release(match: boolean): void;
      replace(): void; revoke(): void;
    };
  }
}

const revoked = new AbortController();
const original = document;
const publication = "2026-12-19T13:00:00.000001Z";
let serving = publication;
let reference: string | undefined = Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2, "0")).join("");
let held: ReturnType<typeof Promise.withResolvers<boolean>> | undefined;
const sample = window.sample = {
  checks: 0, takes: 0, disposed: false,
  hold() { held = Promise.withResolvers<boolean>(); },
  release(match: boolean) { held!.resolve(match); held = undefined; },
  replace() { serving = "2026-12-19T13:00:00.000002Z"; },
  revoke() { revoked.abort(); },
} as Window["sample"];

export const libraryDocumentSource: LibraryDocumentSource = (doc, lifetime) => {
  if (doc !== original || window.scenario === "missing") return null;
  lifetime.addEventListener("abort", () => { sample.disposed = true; reference = undefined; });
  const isCurrent = () => !lifetime.aborted && original === document && serving === publication;
  return {
    revoked: revoked.signal, isCurrent,
    takeReference() {
      sample.takes++;
      const value = reference;
      reference = undefined;
      return window.scenario === "malformed" ? undefined : value;
    },
    async check() {
      sample.checks++;
      if (window.scenario === "stale") sample.replace();
      if (window.scenario === "held-document" && sample.checks === 1) sample.hold();
      // Deliberately ignore cancellation to exercise stale completions.
      return held ? held.promise : isCurrent();
    },
  };
};
