// Fixed historical addresses only. New pages do not acquire a second URL.
export const platformPageMoves = new Map([
  ["/admin/platform", "/platform"],
  ["/admin/platform/access", "/platform/access"],
  ["/admin/platform/access/settings", "/platform/access/settings"],
  ["/admin/platform/notifications", "/platform/notifications"],
  ["/admin/platform/health", "/platform/health"],
  ["/admin/platform/backups", "/platform/backups"],
]);
