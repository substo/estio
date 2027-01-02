/** Shared owner preferences, 20 December 2026 and 2 January 2027. See documentation/ui-design-principles.md.
 * Repository guidance is separate from signed Product decisions and private chat history. */
export const studioNavigationPreference =
  "Use one consistent breadcrumb on every Studio page in Estio and Substo. Start with a link back to Studio. " +
  "Keep the same left alignment and spacing at each screen size, including Settings opened from Studio. " +
  "Keep useful parent links and show the current page without a link. " +
  "Start Settings breadcrumbs at Settings. Match the menu, URL, breadcrumb and active tab to the same hierarchy. " +
  "Give each device type its own page under Devices. Keep SMS and network routing under Mobile and WhatsApp accounts under Connections.";

export const studioNavigationGuidance = "Studio navigation preference: " + studioNavigationPreference;
