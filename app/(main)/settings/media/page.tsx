import { EmptyState } from "@/components/form/content";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { SettingsPage } from "../_components/settings-ui";
import { MediaTrashClient } from "./media-trash-client";

export const metadata = { title: "Media settings" };

export default async function MediaSettingsPage() {
  const access = await getActiveContactsAccess();

  if (!access || access.role !== "ADMIN") {
    return <SettingsPage title="Media">
      <EmptyState title="Admins only">A current ADMIN role is required to manage this location&apos;s media trash.</EmptyState>
    </SettingsPage>;
  }

  return <SettingsPage title="Media" lead="Images removed from properties wait in the trash before they are deleted for good." width="page">
    <MediaTrashClient />
  </SettingsPage>;
}
