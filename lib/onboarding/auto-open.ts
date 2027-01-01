import { cookies } from "next/headers";
import { onboardingActor } from "./actor";
import { ownerAction } from "./owner";
import { loadOnboardingState } from "./research";
import { deferredFor, firstActions, ONBOARDING_LATER_COOKIE, onboardingPath } from "./entry";

/** Preserve the dashboard on lookup failure. Team admins can still edit the profile in Settings. */
export async function onboardingLandingFor(locationId: string, product: "crm" | "studio") {
  try {
    const actor = await onboardingActor(locationId);
    if (!actor) return null;
    const suggested = await ownerAction(actor);
    if (!suggested) return null;
    const { state } = await loadOnboardingState(locationId);
    if (state.status === "done") return { redirect: null, ...firstActions[state.firstAction ?? suggested] };
    const href = onboardingPath(product);
    const later = deferredFor((await cookies()).get(ONBOARDING_LATER_COOKIE)?.value, locationId);
    return { redirect: later ? null : href, href, label: "Resume business setup", collection: null, list: null };
  } catch { return null; }
}
