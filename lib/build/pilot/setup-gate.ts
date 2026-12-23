import { ownerFilingEnabled } from "../owner-filing-access";
import { ownerMode } from "../project-access";

export function pilotSetupEnabled() {
  return ownerMode() === "lookup" && process.env.DEARBUILD_OWNER_PILOT_SETUP_ENABLED === "1";
}

export function productRulesEnabled() {
  return pilotSetupEnabled() && process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED === "1";
}

export function atlasEnabled() {
  return pilotSetupEnabled() && process.env.DEARBUILD_ATLAS_REVIEW_ENABLED === "1";
}

export function libraryLinksEnabled() {
  return pilotSetupEnabled() && process.env.DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED === "1" && ownerFilingEnabled();
}
