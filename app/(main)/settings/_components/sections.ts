import { providerHref, providerIds, providerPages, tenantProvider } from "@/lib/settings/connection-pages";
import type { ConnectionId } from "@/lib/studio/ai/connections";
import { isSubstoSettingsPage } from "@/lib/auth/settings-route-policy";

export type DirectoryItem = { href: string; label: string; description: string; group: string; provider?: ConnectionId; status?: string };
export type SettingsSection = DirectoryItem & { adminOnly?: boolean; adminOnlyIn?: "estio" | "substo"; firstPartyOnly?: boolean };
type App = "estio" | "substo";
type Role = "ADMIN" | "MEMBER" | null;

const social = { href: "/settings/connections/social", label: "Social accounts", description: "YouTube, Instagram, Facebook, TikTok and sharing permissions.", group: "Your account" };

// Keep related entries together. Both menus and the overview use this order after filtering.
const sections: SettingsSection[] = [
  { group: "Essentials", href: "/settings/general", label: "General", description: "Business profile and name." },
  { group: "Essentials", href: "/settings/connections", label: "Connections", description: "Personal accounts, shared services and API keys." },
  { group: "Essentials", href: "/settings/billing", label: "Billing sandbox", description: "Test plans and trials without payments.", adminOnly: true, firstPartyOnly: true },
  { group: "Essentials", href: "/settings/team", label: "Team", description: "Members, roles and invitations.", adminOnlyIn: "estio" },
  { group: "Essentials", href: "/settings/notifications", label: "Notifications", description: "Your reminders, quiet hours and browser alerts." },
  { group: "Essentials", href: "/settings/computer", label: "Devices", description: "Paired computers and mobile devices.", firstPartyOnly: true },
  { group: "Content and AI", href: "/settings/website", label: "Website", description: "Publishing, domains and redirects." },
  { group: "Content and AI", href: "/settings/ai", label: "AI", description: "Models, provider order and usage limits.", firstPartyOnly: true },
  { group: "Content and AI", href: "/settings/knowledge", label: "Knowledge", description: "Review preferences, search and AI controls.", firstPartyOnly: true },
  { group: "Content and AI", href: "/settings/voices", label: "Voice library", description: "Record, design and select narration voices.", firstPartyOnly: true },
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
    && (!impersonating || !["/settings/conversations", "/settings/billing"].includes(section.href))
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
    { group: "Your account", href: "/settings/connections/google", label: "Google Workspace", description: "Sync your Gmail, contacts, calendar and tasks." },
    { group: "Your account", href: "/settings/connections/microsoft", label: "Microsoft Outlook", description: "Sync your email and contacts." },
  );
  if (!estio && admin && !impersonating) items.push({
    group: "Shared with this Brand", href: "/settings/connections/sms-relay", label: "SMS Relay",
    description: "Approve SMS on your iPhone and optionally route WhatsApp Web through it.",
  });
  if (estio && admin) {
    const group = "Shared with this Location";
    items.push({ group, href: "/settings/connections/whatsapp", label: "WhatsApp", description: "Link a phone or use WhatsApp Business." });
    if (!impersonating) items.push({ group, href: "/settings/connections/sms-relay", label: "SMS Relay", description: "Manage phones for SMS and secure delivery." });
    items.push({ group, href: "/settings/connections/old-crm", label: "Old CRM", description: "Listing imports and lead detection." });
    if (ghl) items.push({ group, href: "/settings/connections/ghl", label: "GoHighLevel", description: "Location connection and sync preferences." });
    items.push({ group, href: "/settings/connections/provider-sync", label: "Provider sync", description: "Check updates and retry failed jobs." });
  }
  if (estio && !impersonating) items.push({
    group: "Personal or shared", href: "/settings/connections/chatgpt-subscription",
    label: "ChatGPT subscription", description: "Use your own subscription or one shared with this Location.",
  });
  const group = estio ? "API keys shared with this Location" : "API keys shared with this Brand";
  for (const provider of providerIds) {
    if (tenantHost && (!estio || !admin || impersonating || !tenantProvider(provider))) continue;
    const { label, description } = providerPages[provider];
    items.push({ group, provider, href: providerHref(provider), label, description });
  }
  return items;
}
