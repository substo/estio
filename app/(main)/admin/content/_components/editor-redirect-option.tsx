import { editorUrlChange, normalizeEditorSlug } from "@/lib/website-redirects/editor-path";

import type { RedirectRealm } from "@/lib/website-redirects/policy";

export function EditorRedirectOption({ kind, realm, previous, slug, published }: {
    kind: "page" | "post";
    realm: RedirectRealm;
    previous: { slug: string; published: boolean } | null;
    slug: string;
    published: boolean;
}) {
    const change = editorUrlChange(kind, realm, previous, { slug: normalizeEditorSlug(slug), published });
    if (!change) return null;
    return (
        <label className="fm-check min-w-0" key={change.consent}>
            <input type="checkbox" name="websiteRedirectConsent" value={change.consent} />
            <span className="min-w-0 break-words">
                Create a permanent redirect (301) from <code>{change.source}</code> to <code>{change.destination}</code>.
            </span>
        </label>
    );
}
