import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Workspace from "../../app/(main)/dearbuild/workspace";
import { StudioTenantProvider } from "../../app/(main)/studio/_components/studio-tenant-context";
import { LibraryBrowse } from "../../app/(main)/studio/_components/library-browse";

const hint = { account: "private-user", session: "private-session", location: "private-location" };
const user = { id: hint.account };
const session = { id: hint.session, user, status: "active", actor: null, expireAt: new Date(Date.now() + 3600000) };
const listeners = new Set<(next: object) => void>();
const clerk = {
  status: "ready", loaded: true, isSignedIn: true, user, session,
  on() {}, off() {},
  addListener(fn: (next: object) => void) {
    listeners.add(fn);
    fn(clerk);
    return () => listeners.delete(fn);
  },
};
declare global {
  interface Window {
    scenario: string;
    signOut(): void;
  }
}
Object.assign(window, {
  clerk, signOut: () => listeners.forEach(fn => fn({ user, session: null })),
  auth: { isLoaded: true, isSignedIn: true, userId: user.id, sessionId: session.id, actor: null },
});
const path = location.pathname === "/dearbuild" ? "/dearbuild" : "/studio/library";
const ReviewEntry = window.scenario === "ordinary" ? null : (await import("../../app/(main)/_review/entry")).ReviewEntry;
const entry = ReviewEntry ? <ReviewEntry path={path} hint={hint} /> : null;
createRoot(document.getElementById("root")!).render(<StrictMode>
  {path === "/dearbuild" ? <Workspace>{entry}</Workspace> :
    <StudioTenantProvider locationId={window.scenario === "wrong" ? "other" : hint.location}>
      <LibraryBrowse view="sources" locationId={hint.location} page={0} platform="" hasNext={false}
        records={window.scenario === "populated" ? [{ id: "one", title: "Example source", approved: false,
          archived: false, kind: "reference", source_url: null, summary: null }] : []}>{entry}</LibraryBrowse>
    </StudioTenantProvider>}
</StrictMode>);
