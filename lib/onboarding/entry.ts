import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
/**
 * Where onboarding lives in each product and how the owner leaves it for later. Client-safe and pure.
 * The screen is one shared component; the CRM and Studio each show it inside their own shell.
 */
export const ONBOARDING_LATER_COOKIE = "onboarding_later";
export const onboardingPath = (product: "crm" | "studio") => product === "studio" ? "/studio/onboarding" : "/admin/onboarding";

export type ConnectLink = { label: string; description: string; href: string };
/** Both apps open shared provider keys directly. Only Estio also offers ChatGPT subscriptions. */
export function connectLinks(app: "estio" | "substo"): ConnectLink[] {
  const mac = { label: "A Mac with Codex or Claude", description: "Research on your own ChatGPT or Claude subscription: pair a Mac, turn processing on and keep the Studio companion running.", href: DEVICE_ROUTES.computer };
  return [
    ...(app === "estio" ? [{ label: "ChatGPT subscription", description: "Connect your ChatGPT plan (Codex); no API key needed.", href: "/settings/connections/chatgpt-subscription" }] : []),
    { label: "OpenAI API key", description: "Add your own OpenAI key.", href: "/settings/connections/openai" },
    mac,
  ];
}

/** The landing screens open onboarding unless the owner chose "Later" for this Location in this browser session. */
export const deferredFor = (cookieValue: string | undefined, locationId: string) => cookieValue === locationId;

export const firstActions = {
  contact: { label: "Add a contact and follow-up", href: "/admin/contacts?first=1", collection: "Open contacts", list: "/admin/contacts" },
  idea: { label: "Save an idea in Studio", href: "/studio/content/create?first=idea", collection: "Open content pipeline", list: "/studio/content" },
  script: { label: "Write a script draft", href: "/studio/content/create?first=script", collection: "Open content pipeline", list: "/studio/content" },
};
export type FirstAction = keyof typeof firstActions;

/** Use a fixed destination even for an old or unrecognized answer. */
export function suggestedAction(app: "estio" | "substo", goal: string | null): FirstAction {
  switch (goal) {
    case "contact": case "follow-up": case "listing": return "contact";
    case "idea": case "research": return "idea";
    case "script": return "script";
    default: return app === "estio" ? "contact" : "idea";
  }
}
