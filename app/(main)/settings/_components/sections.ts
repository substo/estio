import { isSubstoSettingsPage } from "@/lib/auth/settings-route-policy";

export type DirectoryItem = { href: string; label: string; description: string; group: string };
export type SettingsSection = DirectoryItem & { adminOnly?: boolean; adminOnlyIn?: "estio" | "substo"; firstPartyOnly?: boolean };
type App = "estio" | "substo";
type Role = "ADMIN" | "MEMBER" | null;

const social = { href: "/account/connections", label: "Social accounts", description: "YouTube, Instagram, Facebook, TikTok and sharing permissions.", group: "Your account" };

// Keep related entries together. Both menus and the overview use this order after filtering.
const sections: SettingsSection[] = [
  { group: "Essentials", href: "/settings/general", label: "General", description: "Business profile and name." },
  { group: "Essentials", href: "/settings/connections", label: "Connections", description: "Personal accounts and shared services." },
  { group: "Essentials", href: "/settings/team", label: "Team", description: "Members, roles and invitations.", adminOnlyIn: "estio" },
  { group: "Essentials", href: "/settings/notifications", label: "Notifications", description: "Your reminders, quiet hours and browser alerts." },
  { group: "Essentials", href: "/settings/computer", label: "Devices", description: "Paired computers and mobile devices.", firstPartyOnly: true },
  { group: "Content and AI", href: "/settings/website", label: "Website", description: "Publishing, domains and redirects." },
  { group: "Content and AI", href: "/settings/ai", label: "AI", description: "Models, provider order and usage limits.", firstPartyOnly: true },
  { group: "Content and AI", href: "/settings/knowledge", label: "Knowledge", description: "Review preferences, search and AI controls.", firstPartyOnly: true },
  { group: "Content and AI", href: "/settings/voices", label: "Voices", description: "Record, design and select narration voices.", firstPartyOnly: true },
  { group: "Content and AI", href: "/settings/automation", label: "Automation", description: "Discovery, monitoring and schedules.", firstPartyOnly: true },
  { group: "Sales and support", href: "/settings/conversations", label: "Conversations", description: "Writing style, reply skills and review preferences.", adminOnly: true },
  { group: "Sales and support", href: "/settings/contacts", label: "Contacts", description: "Contact classification and enrichment.", adminOnly: true },
  { group: "Sales and support", href: "/settings/live-assist", label: "Live Assist", description: "Session preferences and AI controls.", adminOnly: true },
  { group: "Sales and support", href: "/settings/property-media", label: "Property media", description: "AI models for listing images and audio.", adminOnly: true },
  { group: "Sales and support", href: "/settings/prospecting", label: "Prospecting", description: "Lead sources and collection schedules." },
  { group: "Data and storage", href: "/settings/media", label: "Media", description: "Restore or delete images in the trash.", adminOnly: true },
  { group: "Data and storage", href: "/settings/location-data", label: "Location data", description: "Review records kept or removed by cleanups.", adminOnly: true },
];

export function visibleSettingsSections(app: App, role: Role, tenantHost: boolean, impersonating = false): SettingsSection[] {
  // The Settings layout requires a Location. The account route deliberately does not.
  if (!role) return tenantHost || impersonating ? [] : [social];
  return sections.filter(section =>
    (!tenantHost || !section.firstPartyOnly)
    && (!impersonating || section.href !== "/settings/conversations")
    && (app !== "substo" || isSubstoSettingsPage(section.href))
    && (!(section.adminOnly || section.adminOnlyIn === app) || role === "ADMIN")
    && (section.href !== "/settings/connections" || connectionItems(app, role, tenantHost, impersonating).length > 0));
}

export function connectionItems(app: App, role: Role, tenantHost: boolean, impersonating: boolean, ghl = false) {
  const items: DirectoryItem[] = [];
  if (!tenantHost && !impersonating) items.push(social);
  if (!role) return items;
  const estio = app === "estio";
  const admin = role === "ADMIN";
  if (estio && !impersonating) items.push(
    { group: "Your account", href: "/settings/integrations/google", label: "Google Workspace", description: "Sync your Gmail, contacts, calendar and tasks." },
    { group: "Your account", href: "/settings/integrations/microsoft", label: "Microsoft Outlook", description: "Sync your email and contacts." },
  );
  if (estio && admin) {
    const group = "Shared with this Location";
    items.push({ group, href: "/settings/integrations/whatsapp", label: "WhatsApp", description: "Link a phone or use WhatsApp Business." });
    if (!impersonating) items.push({ group, href: "/settings/integrations/sms-relay", label: "SMS Relay", description: "Manage phones for SMS and secure delivery." });
    items.push({ group, href: "/settings/integrations/old-crm", label: "Old CRM", description: "Listing imports and lead detection." });
    if (ghl) items.push({ group, href: "/settings/integrations/ghl", label: "GoHighLevel", description: "Location connection and sync preferences." });
    items.push({ group, href: "/settings/integrations/provider-sync", label: "Provider sync", description: "Check updates and retry failed jobs." });
  }
  const group = "AI services";
  if (!tenantHost) items.push({ group, href: "/settings/ai/connections", label: "AI providers", description: `API keys and models shared by this ${estio ? "Location" : "Brand"}, including OpenAI and Gemini.` });
  else if (estio && admin && !impersonating) items.push(
    { group, href: "/settings/integrations/gemini", label: "Google Gemini", description: "Shared Location API key." },
    { group, href: "/settings/integrations/openai-api", label: "OpenAI API", description: "Shared Location API key." },
  );
  if (estio && !impersonating) items.push({ group, href: "/settings/integrations/chatgpt-subscription", label: "ChatGPT subscription", description: "Your personal subscription or a shared Location subscription." });
  return items;
}
