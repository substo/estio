"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import { MediaGalleryDialog } from "@/components/media/MediaGalleryDialog";

/**
 * Delete a page or post. Asks first, names the item and the consequence, and shows a failure inside the dialog.
 * `remove` is a server action that returns `{ message }`; the message "Success" means it worked.
 */
export function DeleteContentButton({ kind, name, remove, consequence }: {
  kind: "page" | "post";
  name: string;
  remove: () => Promise<{ message?: string } | void>;
  consequence?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const opener = useRef<HTMLButtonElement>(null);

  const confirm = () => start(async () => {
    setError(null);
    try {
      const result = await remove();
      if (result && result.message && result.message !== "Success") {
        setError(result.message === "Unauthorized" ? `You cannot delete this ${kind}.` : `The ${kind} could not be deleted. Try again.`);
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError(`The ${kind} could not be deleted. Check your connection and try again.`);
    }
  });

  return <>
    <FormButton ref={opener} variant="ghost" size="icon-sm" title={`Delete ${name}`} onClick={() => { setError(null); setOpen(true); }}
      icon={<Trash2 aria-hidden="true" />}><span className="fm-sr">Delete {name}</span></FormButton>
    <FormDialog open={open} onOpenChange={(next) => { if (!pending) setOpen(next); }} title={`Delete this ${kind}?`}
      description={<><strong>{name}</strong> will be removed for good.{consequence ? ` ${consequence}` : ""} This cannot be undone.</>}
      onCloseAutoFocus={(event) => { event.preventDefault(); opener.current?.focus(); }}
      actions={<>
        <FormButton variant="surface" onClick={() => setOpen(false)} disabled={pending}>Keep {kind}</FormButton>
        <FormButton variant="danger" onClick={confirm} loading={pending}>Delete {kind}</FormButton>
      </>}>
      {error ? <p role="alert" className="fm-note">{error}</p> : null}
    </FormDialog>
  </>;
}

/** Choose or clear a hero image from the media library, with a preview. Submits the URL in a hidden field named `name`. */
export function HeroImageField({ value, onChange, siteConfig, name = "heroImage", label = "Hero background image", hint }: {
  value: string;
  onChange: (url: string) => void;
  siteConfig: unknown;
  name?: string;
  label?: string;
  hint?: ReactNode;
}) {
  return <div className="fm-label">
    <span>{label}</span>
    <input type="hidden" name={name} value={value} />
    <div className="fm-panel" style={{ gridAutoFlow: "column", gridAutoColumns: "max-content", alignItems: "center", justifyContent: "start", gap: "0.75rem" }}>
      {value ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={value} alt="Hero preview" style={{ width: "6rem", height: "4rem", objectFit: "cover", borderRadius: "var(--form-radius-chip)" }} /> : <span className="fm-meta">No image chosen</span>}
      <MediaGalleryDialog onSelect={onChange} siteConfig={siteConfig} trigger={<FormButton variant="surface" size="sm">{value ? "Change image" : "Choose image"}</FormButton>} />
      {value ? <FormButton variant="ghost" size="sm" onClick={() => onChange("")}>Remove</FormButton> : null}
    </div>
    {hint ? <span className="fm-meta">{hint}</span> : null}
  </div>;
}
