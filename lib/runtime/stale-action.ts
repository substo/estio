// Treat a stale action as a prompt to review the update. Never resubmit a write.
export function isStaleAction(error: unknown): boolean {
  const text = error instanceof Error ? error.name + " " + error.message : typeof error === "string" ? error : "";
  return /failed[- ]to[- ]find[- ]server[- ]action|unrecognizedactionerror|server action.*not found on the server/i.test(text);
}
