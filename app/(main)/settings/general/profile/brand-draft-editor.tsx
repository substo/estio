"use client";

import { useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { brandDraftHref, draftSchema, type BrandDraft, type DraftScope, type DraftSnapshot } from "@/lib/website/brand-draft";
import { SettingsCard } from "../../_components/settings-ui";
import { saveBrandDraftAction } from "./brand-draft-actions";
import { BrandDraftPreview } from "./brand-draft-preview";

const menus = { navLinks: "Navigation", footerLinks: "Footer links", legalLinks: "Legal links" };
type Menu = keyof typeof menus;
type TextKey = Exclude<keyof BrandDraft, Menu>;
const pairs = "grid min-w-0 gap-3 sm:grid-cols-2";

export function BrandDraftEditor({ scope, ...initial }: DraftSnapshot & { scope: DraftScope }) {
  const [draft, setDraft] = useState(initial.draft);
  const [version, setVersion] = useState(initial.version);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState("");
  const form = useRef<HTMLFormElement>(null);

  function change(patch: Partial<BrandDraft>) {
    setDraft(current => ({ ...current, ...patch }));
    setError("");
    setInvalid("");
    setDirty(true);
  }

  function validate() {
    const result = draftSchema.safeParse(draft);
    if (result.success) return result.data;
    const issue = result.error.issues[0];
    const path = issue.path.join(".");
    setInvalid(path);
    const field = form.current?.elements.namedItem(path);
    if (field instanceof HTMLElement) {
      field.focus();
      field.scrollIntoView({ block: "center" });
    }
    setError(issue.message);
    return null;
  }

  async function save() {
    const input = validate();
    if (!input || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await saveBrandDraftAction(scope, version, input);
      if ("error" in result) return setError(result.error);
      setVersion(result.version);
      setDraft(input);
      setDirty(false);
    } catch {
      setError("Could not confirm the save. Check your connection and admin access, then try again.");
    } finally { setBusy(false); }
  }

  function control(name: string) {
    return { className: "fm-field", name, "aria-invalid": invalid === name || undefined,
      "aria-describedby": invalid === name ? "draft-error" : undefined };
  }

  function colour(key: "primary" | "secondary" | "accent", label: string) {
    const value = draft[key];
    return <div className="flex min-w-0 items-end gap-2">
      <Field label={label} className="min-w-0">
        <input {...control(key)} value={value} onChange={e => change({ [key]: e.target.value })} />
      </Field>
      <input type="color" aria-label={"Pick " + label.toLowerCase()} className="size-10 shrink-0 rounded-md"
        value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={e => change({ [key]: e.target.value })} />
    </div>;
  }

  function field(key: TextKey, label: string, type: "text" | "long" | "url" = "text") {
    const props = { ...control(key), value: draft[key] };
    return <Field label={label} className="min-w-0">
      {type === "long"
        ? <textarea {...props} onChange={e => change({ [key]: e.target.value })} />
        : <input {...props} type={type} required={key === "name"} onChange={e => change({ [key]: e.target.value })} />}
    </Field>;
  }

  function menu(key: Menu) {
    const rows = draft[key];
    const title = menus[key];
    return <fieldset className="grid min-w-0 gap-3" key={key}>
      <legend className="fm-h4 mb-2">{title}</legend>
      {rows.map((row, i) => <div key={i} className="grid min-w-0 gap-2 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
        {(["label", "href"] as const).map(col =>
          <Field key={col} className="min-w-0" label={col === "label" ? "Label" : "Address"}>
            <input {...control(key + "." + i + "." + col)} value={row[col]} required
              aria-label={title + " " + (i + 1) + (col === "label" ? " label" : " address")}
              onChange={e => change({ [key]: rows.map((r, n) => n === i ? { ...r, [col]: e.target.value } : r) })} />
          </Field>)}
        <FormButton aria-label={"Remove " + title + " link " + (i + 1)}
          onClick={() => change({ [key]: rows.filter((_, n) => n !== i) })}>Remove</FormButton>
      </div>)}
      <div><FormButton size="sm" disabled={rows.length >= 100} aria-label={"Add link to " + title}
        onClick={() => {
          change({ [key]: [...rows, { label: "", href: "" }] });
          requestAnimationFrame(() => form.current?.querySelector<HTMLInputElement>('[name="' + key + '.' + rows.length + '.label"]')?.focus());
        }}>Add link</FormButton></div>
    </fieldset>;
  }

  return <form ref={form} method="post" className="grid min-w-0 gap-4" noValidate onSubmit={event => {
    event.preventDefault();
    void save();
  }}>
    <div className="sticky top-0 z-10 grid gap-2 bg-form-surface py-2">
      <div className="fm-page-head">
        <p role="status" className="fm-meta">{busy ? "Saving…" : dirty ? "Unsaved changes" : version ? "Private draft saved" : "No saved draft yet"}</p>
        <div className="flex flex-wrap gap-2">
          <FormButton disabled={busy} onClick={() => {
            if (preview || validate()) {
              setPreview(!preview);
              form.current?.scrollIntoView({ block: "start" });
            }
          }}>{preview ? "Edit draft" : "Preview draft"}</FormButton>
          <FormButton variant="primary" type="submit" disabled={!dirty && !!version} loading={busy}>Save draft</FormButton>
        </div>
      </div>
      {error && <p id="draft-error" role="alert" className="fm-body">{error} {!invalid &&
        <a className="underline" href={brandDraftHref} target="_blank" rel="noopener noreferrer">Open saved draft in a new tab</a>}</p>}
    </div>
    {preview ? <BrandDraftPreview draft={draft} /> :
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <SettingsCard id="draft-business" title="Business profile"
          help={!version ? "Start with your current details. Save a draft to return to your edits." : undefined}>
          {field("name", "Business name")}
          {field("description", "Business description", "long")}
        </SettingsCard>
        <SettingsCard id="draft-brand" title="Brand identity">
          <div className={pairs}>{field("brandName", "Website brand name")}{field("tagline", "Tagline")}</div>
          {field("voice", "Brand voice", "long")}
          <div className="grid min-w-0 gap-3 sm:grid-cols-3">
            {colour("primary", "Primary colour")}{colour("secondary", "Secondary colour")}{colour("accent", "Accent colour")}
          </div>
        </SettingsCard>
        <SettingsCard id="draft-images" title="Imagery" help="Enter HTTPS addresses. Preview loads images from their hosts.">
          <div className={pairs}>
            {field("logo", "Logo URL", "url")}{field("lightLogo", "Light logo URL", "url")}
            {field("icon", "Icon URL", "url")}{field("favicon", "Favicon URL", "url")}
            {field("hero", "Cover image URL", "url")}{field("heroAlt", "Cover image description")}
          </div>
        </SettingsCard>
        <SettingsCard id="draft-links" title="Website menus" help="Use site paths or HTTPS addresses. The draft lists nested links individually.">
          {menu("navLinks")}{menu("footerLinks")}{menu("legalLinks")}
          {field("disclaimer", "Footer disclaimer", "long")}
        </SettingsCard>
      </fieldset>}
  </form>;
}
