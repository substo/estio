"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { FormButton, FormDialog } from "@/components/form";
import { useToast } from "@/components/ui/use-toast";

export type PlatformLocationDeletionSummary = {
  id: string;
  name: string;
  isPlatformMaster: boolean;
  users: Array<{ id: string; label: string; email: string }>;
  counts: {
    contacts: number;
    properties: number;
    companies: number;
    projects: number;
    conversations: number;
    pages: number;
    posts: number;
    mediaAssets: number;
    retainedAudits: number;
    externalResources: number;
  };
};

export function DeleteLocationDialog({ location }: { location: PlatformLocationDeletionSummary }) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [confirmationName, setConfirmationName] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const blockedReason = location.isPlatformMaster
    ? "The platform master location is protected."
    : location.counts.retainedAudits > 0
      ? "Retained audit history prevents deletion."
      : location.counts.mediaAssets > 0
        ? "Remove this location's media assets before deleting it."
        : location.counts.externalResources > 0
          ? "Disconnect integrations and release active domains before deleting this location."
          : null;
  const canDelete = !blockedReason && confirmationName.trim() === location.name && !pending;
  const contentCounts = [
    ["contacts", location.counts.contacts],
    ["properties", location.counts.properties],
    ["companies", location.counts.companies],
    ["projects", location.counts.projects],
    ["conversations", location.counts.conversations],
    ["pages", location.counts.pages],
    ["posts", location.counts.posts],
  ] as const;

  async function handleDelete() {
    if (!canDelete) return;
    setPending(true);
    setFailure("");
    try {
      const response = await fetch(`/api/platform/locations/${encodeURIComponent(location.id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmationName }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "The location could not be deleted.");
      setOpen(false);
      setConfirmationName("");
      toast({
        title: "Location deleted",
        description: `${location.name} and its tenant data were permanently removed. Linked user accounts were detached, not deleted.`,
      });
      router.refresh();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The location could not be deleted.");
    } finally {
      setPending(false);
    }
  }

  function close(next: boolean) {
    setOpen(next);
    if (!next) { setConfirmationName(""); setFailure(""); }
  }

  return (
    <>
      <FormButton variant="ghost" size="icon-sm" disabled={location.isPlatformMaster} onClick={() => setOpen(true)}
        aria-label={`Delete ${location.name}`} title={location.isPlatformMaster ? "The platform master location is protected." : undefined} icon={<Trash2 aria-hidden="true" />} />
      <FormDialog open={open} onOpenChange={close} title="Delete location?"
        description={<>This permanently deletes <strong>{location.name}</strong> and its tenant data. User identities remain in Estio and Clerk, but are detached from this location.</>}
        actions={<>
          <FormButton variant="ghost" onClick={() => close(false)}>Cancel</FormButton>
          <FormButton variant="danger" loading={pending} onClick={handleDelete} disabled={!canDelete}>Delete location</FormButton>
        </>}>
        <div className="fm-panel">
          <p className="fm-label">Linked users ({location.users.length})</p>
          {location.users.length ? location.users.map((user) => (
            <p key={user.id} className="fm-meta break-all">{user.label} · {user.email}</p>
          )) : <p className="fm-meta">No linked users</p>}
        </div>
        <dl className="fm-kv-grid">
          {contentCounts.map(([label, count]) => <div key={label} className="fm-kv"><dt>{label[0].toUpperCase() + label.slice(1)}</dt><dd>{count.toLocaleString()}</dd></div>)}
        </dl>
        {blockedReason ? <p className="fm-note" role="alert">{blockedReason}</p> : null}
        <label className="fm-label">
          <span>Type the location name to confirm</span>
          <input className="fm-field" value={confirmationName} onChange={(event) => setConfirmationName(event.target.value)}
            placeholder={location.name} autoComplete="off" disabled={Boolean(blockedReason) || pending} />
        </label>
        {failure ? <p className="fm-note" role="alert">{failure}</p> : null}
      </FormDialog>
    </>
  );
}
