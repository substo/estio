import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getStudioAccess } from "../access";
import { studioDb } from "../studio-db";
import { prismaActorSource } from "./actor";
import { defaultTrendsAuthority } from "./authority";
import { createTrendsInbox } from "./inbox-service";
import { envOptInSource } from "./opt-in";

export type {
  ContenderDetail, ContenderItem, ContenderState, DismissReason, InboxFacets, Result, SubmitCommand, TrendsInboxAccess,
} from "./inbox-service";

/**
 * Studio Trends review inbox, wired to the signed-in session, the Studio database and the phase 1 authority.
 * The actor is always the session account. See inbox-service.ts for the rules.
 */
const inbox = createTrendsInbox({
  db: studioDb,
  getAccess: getStudioAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
  actors: prismaActorSource(),
  authority: defaultTrendsAuthority(),
  envOptIn: envOptInSource(),
});

export const getTrendsInboxAccess = inbox.getTrendsInboxAccess;
export const listContenders = inbox.listContenders;
export const getContender = inbox.getContender;
export const submitContender = inbox.submitContender;
export const decideContender = inbox.decideContender;
export const importContenderLink = inbox.importContenderLink;
export const markContendersSeen = inbox.markContendersSeen;
export const setTrendsEnabled = inbox.setTrendsEnabled;
export const readRankingCandidates = inbox.readRankingCandidates;
export const hydrateRankingContenders = inbox.hydrateRankingContenders;
