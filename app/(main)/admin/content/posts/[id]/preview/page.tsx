import { notFound } from "next/navigation";
import db from "@/lib/db";
import { getWebsitePreviewLocation } from "@/lib/website/preview-access";
import { WebsiteBlogPost } from "@/components/website/blog-post";
import { WebsiteSettingsLink } from "@/components/website/website-settings-link";
import { hostedHtml } from "@/lib/website/hosted-content";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PostPreview({ params }: { params: Promise<{ id: string }> }) {
    const location = await getWebsitePreviewLocation();
    if (!location) notFound();
    const { id } = await params;
    const post = await db.blogPost.findFirst({
        where: { id, locationId: location.id },
        select: { title: true, excerpt: true, content: true, coverImage: true, authorName: true, publishedAt: true },
    });
    if (!post) notFound();
    return <>
        <div className="flex flex-wrap items-center justify-between gap-2 p-6 text-sm text-muted-foreground">
            <p>Saved post preview · Visible only to your Location team</p>
            <WebsiteSettingsLink />
        </div>
        <WebsiteBlogPost post={{ ...post, content: hostedHtml(post.content || "", location.websiteSlug || "preview") }} />
    </>;
}
