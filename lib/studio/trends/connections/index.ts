import "server-only";
import { auth } from "@clerk/nextjs/server";
import { studioDb } from "../../studio-db";
import { defaultConnectionSource } from "../connection-sources";
import { getTrendsInboxAccess } from "../inbox";
import { createConnectionsService } from "./service";
import { createConnectionsRouteHandlers } from "./route-handlers";

/** Wired to the signed-in session, the Studio database and the real connection sources. */
const service = createConnectionsService({
  db: studioDb,
  getAccess: getTrendsInboxAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
  source: defaultConnectionSource(studioDb),
});

export const connectionsHandlers = createConnectionsRouteHandlers(service);
