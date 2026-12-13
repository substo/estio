"use client";

import Link from "next/link";
import { useEffect, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";

const KEY = "kf-evidence-opener";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store | null => { try { return window.sessionStorage; } catch { return null; } };

/** Remember which control opened a saved citation, so Back can return focus to it. */
export function rememberEvidenceOpener(id: string, storage: Store | null = store()) {
  try { storage?.setItem(KEY, id); } catch { /* Storage can be blocked. Focus then stays where the browser puts it. */ }
}

/** Focus the remembered opener once, if it is on this page. Returns whether focus moved. */
export function restoreEvidenceFocus(find: (id: string) => HTMLElement | null, storage: Store | null = store()) {
  let id: string | null = null;
  try { id = storage?.getItem(KEY) ?? null; } catch { return false; }
  const target = id ? find(id) : null;
  if (target) {
    try { storage?.removeItem(KEY); } catch { /* Optional storage */ }
    target.focus();
  }
  return Boolean(target);
}

/** A link to the saved evidence viewer that remembers itself as the opener. */
export function EvidenceLink({ openerId, onClick, ...props }: ComponentProps<typeof Link> & { openerId: string }) {
  return <Link {...props} id={openerId} onClick={event => { rememberEvidenceOpener(openerId); onClick?.(event); }} />;
}

/** Mount once on a page that links to the viewer. */
export function EvidenceFocusReturn() {
  useEffect(() => { restoreEvidenceFocus(id => document.getElementById(id)); }, []);
  return null;
}

/** Back to where the viewer was opened, or to a stable page when it was opened from a saved address. */
export function EvidenceBackButton({ fallbackHref }: { fallbackHref: string }) {
  return <Button type="button" size={null} variant={null} className="studio-action studio-action-compact"
    onClick={() => { if (window.history.length > 1) window.history.back(); else window.location.assign(fallbackHref); }}>Back</Button>;
}
