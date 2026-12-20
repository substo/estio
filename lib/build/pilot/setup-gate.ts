import { ownerMode } from "../project-access";

export function pilotSetupEnabled() {
  return ownerMode() === "lookup" && process.env.DEARBUILD_OWNER_PILOT_SETUP_ENABLED === "1";
}
