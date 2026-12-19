"use client";

import { useActionState, useState } from "react";
import Image from "next/image";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { upsertPost } from "@/app/(main)/admin/content/actions";
import { CloudflareImageUploader } from "@/components/media/CloudflareImageUploader";
import { getImageDeliveryUrl } from "@/lib/cloudflareImages";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { Field } from "@/components/form/content";
import type { RedirectRealm } from "@/lib/website-redirects/policy";
import { EditorRedirectOption } from "../../_components/editor-redirect-option";
import { saveFailureText } from "../../_components/content-text";

export function PostForm({ initialData, locationId, realm, canCreateRedirect }: { initialData?: any, locationId: string, realm: RedirectRealm, canCreateRedirect: boolean }) {
    const [title, setTitle] = useState(initialData?.title || "");
    const [published, setPublished] = useState(Boolean(initialData?.published));
    const [slug, setSlug] = useState(initialData?.slug || "");
    const [content, setContent] = useState(initialData?.content || "");
    const [coverImageId, setCoverImageId] = useState(initialData?.coverImage || "");
    const [state, formAction, pending] = useActionState(upsertPost, { message: "" } as { message?: string });

    return (
        <form action={formAction} className="grid gap-4">
            <input type="hidden" name="id" value={initialData?.id || ""} />
            <input type="hidden" name="locationId" value={locationId} />

            <section className="fm-panel" style={{ gap: "0.9rem", padding: "1.1rem 1.25rem" }}>
                <div style={{ display: "grid", gap: "0.9rem", gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))" }}>
                    <Field label="Post title"><input className="fm-field" name="title" value={title} onChange={(event) => setTitle(event.target.value)} required placeholder="Market analysis" /></Field>
                    <Field label="Address" hint="Shown as /blog/your-address. Letters, numbers and dashes."><input className="fm-field" name="slug" value={slug} onChange={(event) => setSlug(event.target.value)} required placeholder="market-analysis" /></Field>
                </div>

                <div className="fm-label">
                    <span>Cover image</span>
                    {coverImageId ? (
                        <div style={{ position: "relative", height: "10rem", borderRadius: "var(--form-radius-field)", overflow: "hidden" }}>
                            <Image src={getImageDeliveryUrl(coverImageId, "public")} alt="Cover preview" fill sizes="(max-width: 54rem) 100vw, 54rem" className="object-cover" />
                            <FormButton variant="surface" size="sm" onClick={() => setCoverImageId("")} style={{ position: "absolute", top: "0.5rem", right: "0.5rem" }}>Remove cover</FormButton>
                        </div>
                    ) : (
                        <CloudflareImageUploader locationId={locationId} onUploaded={(id) => setCoverImageId(id)} />
                    )}
                    <input type="hidden" name="coverImage" value={coverImageId} />
                </div>
            </section>

            <section className="fm-panel" style={{ gap: "0.5rem", padding: "1.1rem 1.25rem" }}>
                <span className="fm-label"><span>Content</span></span>
                <RichTextEditor value={content} onChange={setContent} />
                <input type="hidden" name="content" value={content} />
            </section>

            <label className="fm-check">
                <input type="checkbox" name="published" checked={published} onChange={(event) => setPublished(event.target.checked)} />
                <span>Publish on the blog. Leave unticked to keep it as a draft.</span>
            </label>
            {canCreateRedirect && <EditorRedirectOption kind="post" realm={realm} previous={initialData ?? null} slug={slug} published={published} />}

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>
                <FormButton type="submit" variant="primary" loading={pending}>Save post</FormButton>
                <FormButtonLink href="/admin/content/posts" variant="surface">Cancel</FormButtonLink>
                {state?.message && !pending ? <p role="alert" className="fm-note">{saveFailureText(state.message)}</p> : null}
            </div>
        </form>
    );
}
