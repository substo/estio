import "server-only";
import { architecture, scopeArchitecture, type Architecture, type MapEdition } from "./architecture-api";
import snapshot from "./architecture-source.json";
import { adminProject, BuildForbidden, ownerMode, projectIdOf, type BuildAdmin } from "./project-access";

// Only build-time source evidence is cached. The route pins current owner access
// before and after each read. There is no filesystem or database graph fallback.
let verified: Architecture | undefined;
export function readArchitecture(actor: BuildAdmin, app?: MapEdition) {
  if (ownerMode() !== "lookup" || projectIdOf(adminProject(actor,"read")) !== "estio-pilot")
    throw new BuildForbidden();
  verified ??= architecture.parse({ ...snapshot, app: null });
  return scopeArchitecture(verified, app);
}
