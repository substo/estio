import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../components/form";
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
    changeView(): void;
    ordinaryActions: number;
  }
}
Object.assign(window, {
  clerk, signOut: () => listeners.forEach(fn => fn({ user, session: null })),
  auth: { isLoaded: true, isSignedIn: true, userId: user.id, sessionId: session.id, actor: null },
});
const path = location.pathname === "/dearbuild" ? "/dearbuild" : "/studio/library";
const ReviewEntry = window.scenario === "ordinary" ? null : (await import("../../app/(main)/_review/entry")).ReviewEntry;
const entry = ReviewEntry ? <ReviewEntry path={path} hint={hint} /> : null;
const root = createRoot(document.getElementById("root")!);
window.ordinaryActions = 0;
for (const name of ["click", "pointerdown", "submit", "input"]) {
  document.addEventListener(name, event => {
    if (event.target instanceof Element && event.target.closest("[data-app-shell]")) window.ordinaryActions++;
  }, true);
}
function render(view: "sources" | "channels") {
  root.render(<StrictMode>
    {path === "/dearbuild" ? <Workspace>{entry}</Workspace> :
      <FormScope theme="light" reduceMotion><div data-app-shell="default">
        <StudioTenantProvider locationId={window.scenario === "wrong" ? "other" : hint.location}>
          <LibraryBrowse view={view} locationId={hint.location} page={0} platform="" hasNext={false}
            records={window.scenario === "populated" ? [{ id: "one", title: "Example source", approved: false,
              archived: false, kind: "reference", source_url: null, summary: null }] : []}>{entry}</LibraryBrowse>
        </StudioTenantProvider>
      </div></FormScope>}
  </StrictMode>);
}
render(window.scenario === "channels" ? "channels" : "sources");
window.changeView = () => render("channels");
