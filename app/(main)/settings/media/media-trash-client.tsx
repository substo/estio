"use client";

import { useState, useEffect, useCallback } from "react";
import { ImageIcon } from "lucide-react";
import { toast } from "sonner";
import { FormButton } from "@/components/form/button";
import { EmptyState } from "@/components/form/content";
import { FormDialog } from "@/components/form/overlays";
import { CloudflareImage } from "@/components/media/CloudflareImage";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { SettingsCard } from "../_components/settings-ui";
import { SaveNote } from "../_components/settings-controls";
import {
  listTrashedMediaAction,
  purgeExpiredMediaAction,
  restoreMediaAssetAction,
} from "./actions";

interface TrashedAsset {
  id: string;
  cloudflareImageId: string;
  url: string;
  deletedAt: string | null;
  retentionDays: number;
  expiresAt: string | null;
}

export function MediaTrashClient() {
  const [assets, setAssets] = useState<TrashedAsset[]>([]);
  const [total, setTotal] = useState(0);
  const [expiredTotal, setExpiredTotal] = useState(0);
  const [retentionDays, setRetentionDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [purging, setPurging] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await listTrashedMediaAction();
      setAssets(result.assets);
      setTotal(result.total);
      setExpiredTotal(result.expiredTotal);
      setRetentionDays(result.retentionDays);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "The trash could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const purgeCount = Math.min(expiredTotal, 100);

  const handlePurge = async () => {
    setPurging(true);
    setPurgeError(null);
    try {
      const result = await purgeExpiredMediaAction();
      setPurgeOpen(false);
      toast.success(`Deleted ${result.purgedCount} image${result.purgedCount === 1 ? "" : "s"} for good`, {
        description: result.failedCount > 0
          ? `${result.failedCount} could not be deleted. Try again later.`
          : "The expired images were removed from Cloudflare.",
      });
      await loadAssets();
    } catch (err) {
      setPurgeError(err instanceof Error ? err.message : "The purge failed. Nothing was deleted.");
    } finally {
      setPurging(false);
    }
  };

  const handleRestore = async (cloudflareImageId: string) => {
    setRestoringId(cloudflareImageId);
    setRestoreError(null);
    try {
      await restoreMediaAssetAction(cloudflareImageId);
      toast.success("Image restored", { description: "You can attach it to a property again." });
      await loadAssets();
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : "The image could not be restored.");
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <>
      <SettingsCard id="trash" title="Media trash"
        help={`Removed images are kept for ${retentionDays} days. After that they can be deleted for good from Cloudflare.`}
        actions={<FormButton variant="secondary" size="sm" loading={loading} onClick={() => void loadAssets()}>Refresh</FormButton>}>
        {!loading && !loadError ? (
          <p className="fm-meta" role="status">
            {total === 0 ? "The trash is empty."
              : `${total} in the trash${total > assets.length ? `, showing ${assets.length}` : ""}. ${expiredTotal > 0 ? `${expiredTotal} past the ${retentionDays}-day limit.` : `All are within the ${retentionDays}-day limit.`}`}
          </p>
        ) : null}
        {restoreError ? <SaveNote error={restoreError} /> : null}

        {loadError ? (
          <EmptyState title="The trash could not be loaded" action={<FormButton variant="primary" onClick={() => void loadAssets()}>Try again</FormButton>}>{loadError}</EmptyState>
        ) : loading ? (
          <p className="fm-meta" role="status">Loading the trash…</p>
        ) : assets.length === 0 ? (
          <EmptyState title="The trash is empty">Images you remove from properties appear here, so you can restore them.</EmptyState>
        ) : (
          <ul className="fm-set-grid" style={{ listStyle: "none", margin: 0, padding: 0, gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 11rem), 1fr))" }}>
            {assets.map((asset) => {
              const isExpired = asset.expiresAt ? new Date(asset.expiresAt) <= new Date() : false;
              const daysRemaining = asset.expiresAt
                ? Math.max(0, Math.ceil((new Date(asset.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
                : null;
              const restoring = restoringId === asset.cloudflareImageId;
              return (
                <li key={asset.id} className="fm-set-stat" style={{ padding: "0.5rem", gap: "0.5rem" }}>
                  <div style={{ aspectRatio: "1 / 1", overflow: "hidden", borderRadius: "var(--form-radius-field)", background: "var(--form-soft)" }}>
                    {asset.cloudflareImageId ? (
                      <CloudflareImage imageId={asset.cloudflareImageId} variant="public" className="h-full w-full object-cover opacity-70"
                        width={200} height={200} alt="Image in the trash" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center"><ImageIcon className="h-8 w-8" aria-hidden="true" /></div>
                    )}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.35rem" }}>
                    <span className={isExpired ? "fm-tag fm-tag--warn" : "fm-tag"}>{isExpired ? "Can be deleted" : `${daysRemaining ?? "?"} days left`}</span>
                    {asset.deletedAt ? <span className="fm-meta">Removed <StudioTime value={asset.deletedAt} style="date" /></span> : null}
                  </div>
                  <FormButton size="sm" loading={restoring} onClick={() => void handleRestore(asset.cloudflareImageId)}>Restore</FormButton>
                </li>
              );
            })}
          </ul>
        )}
      </SettingsCard>

      <SettingsCard id="danger-zone" danger title="Danger zone"
        help={expiredTotal === 0 ? `Nothing is past the ${retentionDays}-day limit yet, so there is nothing to delete for good.` : `Delete the images that are past the ${retentionDays}-day limit. This cannot be undone.`}
        actions={<FormButton variant="danger" disabled={loading || expiredTotal === 0} onClick={() => { setPurgeError(null); setPurgeOpen(true); }}>
          {expiredTotal > 0 ? `Delete ${expiredTotal} expired for good…` : "Delete expired for good…"}</FormButton>}>
      </SettingsCard>

      <FormDialog open={purgeOpen} onOpenChange={(next) => { if (!purging) setPurgeOpen(next); }}
        title="Delete expired images for good?"
        description={`This removes up to ${purgeCount} of ${expiredTotal} expired image${expiredTotal === 1 ? "" : "s"} from this location and from Cloudflare. It cannot be undone.${expiredTotal > purgeCount ? " Run it again for the rest." : ""}`}
        actions={<>
          <FormButton disabled={purging} onClick={() => setPurgeOpen(false)}>Cancel</FormButton>
          <FormButton variant="danger" loading={purging} onClick={() => void handlePurge()}>Delete {purgeCount} for good</FormButton>
        </>}>
        {purgeError ? <p role="alert" className="fm-set-status fm-set-status--error">{purgeError}</p> : null}
      </FormDialog>
    </>
  );
}
