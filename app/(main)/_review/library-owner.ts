const launcher = "https://estio.co/dearbuild";
const library = "https://estio.co/studio/library";

export function initialOwner(): Document | null {
  try {
    const owner: Window | null = window.opener;
    const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (window === window.top && window.location.href === library && document.referrer === launcher &&
        history.length === 1 && entry?.name === library && entry.type === "navigate" && entry.redirectCount === 0 &&
        owner && owner !== window && !owner.closed && owner.top === owner && owner.location.href === launcher &&
        owner.document.defaultView === owner) return owner.document;
  } catch { /* Missing or isolated opener. */ }
  return null;
}
