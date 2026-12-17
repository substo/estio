/** What a person reads when a save fails. The actions return short codes such as "Unauthorized". */
export function saveFailureText(message: string | undefined) {
  if (!message) return "The changes could not be saved. Try again.";
  if (message.startsWith("Unauthorized")) return "You cannot change this here. Only Location admins can.";
  return message;
}

/** Where a published page, post or system page is live. Localhost uses http and port 3000. */
export function liveBase(domain: string | null | undefined) {
  const host = domain || "";
  const local = host.includes("localhost");
  return `${local ? "http" : "https"}://${host}${local ? ":3000" : ""}`;
}
