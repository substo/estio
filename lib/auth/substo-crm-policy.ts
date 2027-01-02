/** Default-deny application firewall. Add routes only after auditing tenant authority. */
export const SUBSTO_CRM_PAGE_PATTERNS = [
  /^\/admin$/,
  /^\/admin\/contacts(?:\/[^/]+\/(?:view|edit))?$/,
  /^\/admin\/companies(?:\/[^/]+\/view)?$/,
  /^\/admin\/projects$/,
  /^\/admin\/conversations$/,
  /^\/admin\/content\/(?:pages|posts)(?:\/[^/]+)?$/,
  /^\/admin\/content\/website\/(?:appearance|navigation)$/,
  /^\/admin\/content\/home$/,
  /^\/admin\/content\/(?:pages|posts)\/[^/]+\/preview$/,
  // Business onboarding: authorised per Location by its page and API (admins change, members read).
  /^\/admin\/onboarding$/,
  /^\/admin\/user-profile(?:\/.*)?$/,
] as const;

export const SUBSTO_CRM_API_PATTERNS = [
  /^\/api\/admin\/public-site-domains(?:\/[^/]+(?:\/(?:promote|retry|verify))?)?$/,
  // Native iPhone credentials and signed-in device administration have separate handler guards.
  /^\/api\/sms-relay\/gateway\/(?:pair|confirm|jobs|job-result|unpair)$/,
  /^\/api\/device-relay\/v1\/tunnel-token$/,
  /^\/api\/sms-relay\/devices\/(?:initiate-pairing|c[a-z0-9]{24})$/,
  /^\/api\/admin\/whatsapp-egress\/(?:status|bind|reconnect)$/,
  /^\/api\/admin\/conversations\/whatsapp-web-bridge-status$/,
  /^\/api\/app-update$/,
  /^\/api\/active-location$/,
  /^\/api\/admin\/location-session-activity$/,
  /^\/api\/admin\/conversations\/[^/]+\/message-window$/,
  /^\/api\/admin\/conversations\/knowledge$/,
  /^\/api\/admin\/conversations\/translate-(?:message|thread)$/,
  /^\/api\/conversations\/(?:events|draft-stream|summarize-stream|preview-reply-translation)$/,
  /^\/api\/notifications\/(?:events|subscriptions)$/,
  /^\/api\/media\/attachments\/[^/]+$/,
  /^\/api\/images\/direct-upload$/,
  /^\/api\/onboarding$/,
] as const;

export function isSubstoCrmPage(path: string): boolean {
  return SUBSTO_CRM_PAGE_PATTERNS.some((pattern) => pattern.test(path));
}
export function isSubstoCrmApi(path: string): boolean {
  return SUBSTO_CRM_API_PATTERNS.some((pattern) => pattern.test(path));
}

/** Property workflows embedded in contact CRUD are subject to the same boundary. */
export function hasPropertyContactInput(input: Record<string, unknown>): boolean {
  if (input.roleType === "property") return true;
  return Object.entries(input).some(([key, value]) =>
    /^(properties(?:Interested|Inspected|Emailed|Matched)|matching|propertyWon)/.test(key)
    && value !== null && value !== undefined && value !== "" && value !== false
    && value !== "[]" && !(Array.isArray(value) && value.length === 0),
  );
}
