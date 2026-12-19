"use client";

import { useState, useActionState, useEffect, useRef } from "react";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { upsertPage } from "@/app/(main)/admin/content/actions";
import { generateContentFromUrl } from "@/app/(main)/admin/content/ai-actions";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { GEMINI_FLASH_LATEST_ALIAS, GOOGLE_AI_MODELS } from "@/lib/ai/models";
import { getAiModelPickerDefaultsAction } from "@/app/(main)/admin/conversations/actions";
import { BlockEditor } from "./block-editor";

import { PublicBlockRenderer } from "@/app/(public-site)/_components/public-block-renderer";
import { SiteThemeWrapper } from "@/components/site-theme-wrapper";
import { HeroImageField } from "../../_components/content-client";
import type { RedirectRealm } from "@/lib/website-redirects/policy";
import { EditorRedirectOption } from "../../_components/editor-redirect-option";
import { saveFailureText } from "../../_components/content-text";
import { Pencil } from "lucide-react";

const initialState = {
    message: "",
};

export function PageForm({
    initialData,
    siteConfig,
    locationId,
    realm,
    canCreateRedirect,
}: {
    initialData?: any;
    siteConfig?: any;
    locationId: string;
    realm: RedirectRealm;
    canCreateRedirect: boolean;
}) {
    const [title, setTitle] = useState(initialData?.title || "");
    const [published, setPublished] = useState(Boolean(initialData?.published));
    const [slug, setSlug] = useState(initialData?.slug || "");
    const [metaTitle, setMetaTitle] = useState(initialData?.metaTitle || "");
    const [metaDescription, setMetaDescription] = useState(initialData?.metaDescription || "");
    const [previewMode, setPreviewMode] = useState(false);

    // Initialize blocks from JSON or legacy content
    const [blocks, setBlocks] = useState<any[]>(
        initialData?.blocks && Array.isArray(initialData.blocks)
            ? initialData.blocks
            : initialData?.content
                ? [{ type: "text", htmlContent: initialData.content }]
                : []
    );

    const [headerStyle, setHeaderStyle] = useState<string>(initialData?.headerStyle || "");
    const [heroImageUrl, setHeroImageUrl] = useState<string>(initialData?.heroImage || "");
    const [importUrl, setImportUrl] = useState("");
    const [isImporting, setIsImporting] = useState(false);
    const [brandVoiceOverride, setBrandVoiceOverride] = useState("");
    const [extractionModel, setExtractionModel] = useState(GEMINI_FLASH_LATEST_ALIAS);
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [availableModels, setAvailableModels] = useState<any[]>([]);
    const hasUserSelectedExtractionModelRef = useRef(false);

    useEffect(() => {
        let mounted = true;
        getAiModelPickerDefaultsAction().then(({ models, defaults }) => {
            if (mounted && models && models.length > 0) {
                setAvailableModels(models);
                if (!hasUserSelectedExtractionModelRef.current && defaults?.extraction) {
                    setExtractionModel(defaults.extraction);
                }
            }
        }).catch(err => console.error(err));
        return () => { mounted = false; };
    }, []);

    // @ts-ignore
    const [state, formAction, pending] = useActionState(upsertPage, initialState);

    const handleImport = async () => {
        if (!importUrl) {
            toast.error("Please enter a URL to import.");
            return;
        }

        setIsImporting(true);
        try {
            const result = await generateContentFromUrl(importUrl, undefined, brandVoiceOverride, extractionModel);

            if (result.success) {
                if (result.title) setTitle(result.title);
                if (result.slug) setSlug(result.slug);
                if (result.blocks) {
                    setBlocks(result.blocks);
                } else if (result.content) {
                    // Fallback for legacy text return
                    setBlocks([{ type: "text", htmlContent: result.content }]);
                }
                toast.success("Content imported & structured successfully!");
            } else {
                toast.error(result.error || "Failed to import content.");
            }
        } catch (error) {
            console.error(error);
            toast.error("An unexpected error occurred.");
        } finally {
            setIsImporting(false);
        }
    };

    if (previewMode) {
        return (
            <div className="grid gap-3">
                <div className="fm-toolbar" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                    <p className="fm-meta">Preview of {title || "this page"} on {siteConfig?.domain || "your domain"}. Nothing is saved yet.</p>
                    <FormButton variant="surface" icon={<Pencil aria-hidden="true" />} onClick={() => setPreviewMode(false)}>Back to editing</FormButton>
                </div>
                {/* The public site renders in its own theme on purpose. */}
                <div style={{ borderRadius: "var(--form-radius-field)", overflow: "hidden", minHeight: "30rem", background: "#fff" }}>
                    <SiteThemeWrapper siteConfig={siteConfig}>
                        <PublicBlockRenderer blocks={blocks} siteConfig={siteConfig} />
                    </SiteThemeWrapper>
                </div>
            </div>
        );
    }

    return (
        <div className="grid gap-4">
            <details className="fm-panel" style={{ padding: "0.9rem 1.25rem" }}>
                <summary style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 600 }}>
                    <Sparkles aria-hidden="true" style={{ width: "1.1rem", height: "1.1rem" }} /> Import from a web page with AI
                </summary>
                <div style={{ display: "grid", gap: "0.75rem", marginTop: "0.75rem" }}>
                    <p className="fm-meta">Enter a web address. AI reads the page structure (hero, forms and so on) and rebuilds it with this site&apos;s sections. It replaces the title, address and sections below, so check them before you save.</p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                        <input className="fm-field" style={{ flex: "1 1 16rem", width: "auto" }} type="url" aria-label="Address of the page to import" placeholder="https://example.com/source-page"
                            value={importUrl} onChange={(e) => setImportUrl(e.target.value)} />
                        <FormButton variant="primary" onClick={handleImport} loading={isImporting}>{isImporting ? "Reading the page" : "Import and rebuild"}</FormButton>
                    </div>
                    <div style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))" }}>
                        <Field label="Brand voice for this page (optional)">
                            <input className="fm-field" placeholder="Specific tone for this page" value={brandVoiceOverride} onChange={(e) => setBrandVoiceOverride(e.target.value)} />
                        </Field>
                        <Field label="Model that reads the page">
                            <select className="fm-field" value={extractionModel}
                                onChange={(e) => { hasUserSelectedExtractionModelRef.current = true; setExtractionModel(e.target.value); }}>
                                {(availableModels.length > 0 ? availableModels : GOOGLE_AI_MODELS).map((model) => (
                                    <option key={model.value} value={model.value}>{model.label}</option>
                                ))}
                            </select>
                        </Field>
                    </div>
                </div>
            </details>

            <form action={formAction} className="grid gap-4">
                <input type="hidden" name="id" value={initialData?.id || ""} />
                <input type="hidden" name="locationId" value={locationId} />
                <input type="hidden" name="blocks" value={JSON.stringify(blocks)} />
                {/* Keep legacy content field synced with first text block for fallback */}
                <input type="hidden" name="content" value={blocks.find(b => b.type === "text")?.htmlContent || ""} />

                <section className="fm-panel" style={{ gap: "0.9rem", padding: "1.1rem 1.25rem" }}>
                    <div style={{ display: "grid", gap: "0.9rem", gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))" }}>
                        <Field label="Page title"><input className="fm-field" name="title" value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="About us" /></Field>
                        <Field label="Address" hint="Shown as /your-address. Letters, numbers and dashes."><input className="fm-field" name="slug" value={slug} onChange={(e) => setSlug(e.target.value)} required placeholder="about-us" /></Field>
                    </div>
                    <Field label="Header style on this page" hint="Overrides the website's header setting for this page only.">
                        <select className="fm-field" name="headerStyle" value={headerStyle} onChange={(e) => setHeaderStyle(e.target.value)}>
                            <option value="">Use the website setting</option>
                            <option value="transparent">Transparent (over the hero image)</option>
                            <option value="solid">Solid</option>
                        </select>
                    </Field>
                    {headerStyle === "transparent"
                        ? <HeroImageField value={heroImageUrl} onChange={setHeroImageUrl} siteConfig={siteConfig} hint="A transparent header needs a hero image." />
                        : <input type="hidden" name="heroImage" value="" />}
                </section>

                <section className="fm-panel" style={{ gap: "0.9rem", padding: "1.1rem 1.25rem" }}>
                    <h2 className="fm-h3">Search engines</h2>
                    <Field label="Meta title"><input className="fm-field" name="metaTitle" value={metaTitle} onChange={(event) => setMetaTitle(event.target.value)} placeholder="Leave blank to use the page title" /></Field>
                    <Field label="Meta description"><input className="fm-field" name="metaDescription" value={metaDescription} onChange={(event) => setMetaDescription(event.target.value)} placeholder="A short description for search results" /></Field>
                </section>

                <div style={{ display: "grid", gap: "0.5rem" }}>
                    <h2 className="fm-h3">Page sections</h2>
                    <BlockEditor
                        blocks={blocks}
                        onChange={setBlocks}
                        onPreview={() => setPreviewMode(true)}
                        siteConfig={siteConfig}
                    />
                </div>

                <label className="fm-check">
                    <input type="checkbox" name="published" checked={published} onChange={(event) => setPublished(event.target.checked)} />
                    <span>Publish on the live site. Leave unticked to keep it as a draft.</span>
                </label>
                {canCreateRedirect && <EditorRedirectOption kind="page" realm={realm} previous={initialData ?? null} slug={slug} published={published} />}

                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>
                    <FormButton type="submit" variant="primary" loading={pending}>Save page</FormButton>
                    <FormButtonLink href="/admin/content/pages" variant="surface">Cancel</FormButtonLink>
                    {state?.message && !pending ? <p role="alert" className="fm-note">{saveFailureText(state.message)}</p> : null}
                </div>
            </form>
        </div>
    );
}
