/** Plain-language status for a saved AI run. The raw job status is never shown to the user. */
export function reviewStatusLabel(done: boolean, status: string | null | undefined, doneLabel: string): string {
  if (done) return doneLabel;
  switch (status) {
    case "queued": return "Waiting to start";
    case "running": return "Working on it";
    case "failed": case "dead": return "Failed";
    case "cancelled": return "Cancelled";
    default: return status ? "Processing" : "Status unavailable";
  }
}

/** True while a run can still finish, so the page keeps refreshing. */
export function reviewIsWorking(done: boolean, status: string | null | undefined): boolean {
  return !done && (status === "queued" || status === "running");
}

export const reviewTime = (value: string | Date) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Nicosia" });
