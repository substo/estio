import Image from "next/image";
import Link from "next/link";
import { ExternalLink, Pencil, Plus } from "lucide-react";
import { getLocationConfig } from "@/lib/location-config/service";
import { sitePath } from "@/lib/substo-sites/policy";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getLocationContext } from "@/lib/auth/location-context";
import db from "@/lib/db";
import { EmptyState, FormPage } from "@/components/form/content";
import { FormButtonLink } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { deletePost } from "@/app/(main)/admin/content/actions";
import { getImageDeliveryUrl } from "@/lib/cloudflareImages";
import { ContentHead } from "../_components/content-head";
import { liveBase } from "../_components/content-text";
import { DeleteContentButton } from "../_components/content-client";

export default async function PostsListPage() {
    const realm = await getRequestAuthRealm();
    const orgId = (await getLocationContext())?.id;

    if (!orgId) return <FormPage width="narrow"><EmptyState title="This page could not be opened">The Location was not found. Reload the page, or choose a Location again.</EmptyState></FormPage>;

    const [posts, siteConfig, location] = await Promise.all([
        db.blogPost.findMany({ where: { locationId: orgId }, orderBy: { updatedAt: "desc" } }),
        getLocationConfig(orgId),
        db.location.findUnique({ where: { id: orgId }, select: { timeZone: true } }),
    ]);
    const timeZone = location?.timeZone ?? null;

    const substoBase = siteConfig?.substoSitePublished && siteConfig.substoSiteSlug ? sitePath(siteConfig.substoSiteSlug) : null; // "" is the platform site (root of substo.com)
    const base = liveBase(siteConfig?.domain || "your-domain.com");
    const liveHref = (post: { slug: string; published: boolean }) => !post.published ? undefined
        : realm === "estio" ? `${base}/blog/${post.slug}`
        : substoBase !== null ? `${substoBase}/blog/${encodeURIComponent(post.slug)}` : undefined;

    const cover = (post: { coverImage: string | null; title: string }) => post.coverImage
        ? <div className="fm-thumb" style={{ position: "relative", width: "3rem", height: "3rem", flex: "none", overflow: "hidden" }}>
            <Image src={getImageDeliveryUrl(post.coverImage, "public")} alt="" fill sizes="48px" className="object-cover" />
        </div>
        : <div className="fm-thumb" style={{ width: "3rem", height: "3rem", flex: "none", display: "grid", placeItems: "center" }} aria-hidden="true"><span className="fm-meta">None</span></div>;

    const actions = (post: (typeof posts)[number]) => {
        const href = liveHref(post);
        return <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
            <FormButtonLink href={`/admin/content/posts/${post.id}`} variant="ghost" size="icon-sm" title={`Edit ${post.title}`} icon={<Pencil aria-hidden="true" />}><span className="fm-sr">Edit {post.title}</span></FormButtonLink>
            {href ? <FormButtonLink href={href} target="_blank" rel="noopener noreferrer" variant="ghost" size="icon-sm" title={`View ${post.title} live`} icon={<ExternalLink aria-hidden="true" />}><span className="fm-sr">View {post.title} live (opens in a new tab)</span></FormButtonLink> : null}
            <DeleteContentButton kind="post" name={post.title} remove={deletePost.bind(null, post.id)} consequence="Its address will stop working." />
        </div>;
    };
    const status = (post: { published: boolean }) => <span className={post.published ? "fm-tag fm-tag--ok" : "fm-tag"}>{post.published ? "Published" : "Draft"}</span>;

    return (
        <FormPage width="page">
            <ContentHead
                title="Blog posts"
                lead={posts.length === 0 ? "Your blog" : `${posts.length} ${posts.length === 1 ? "post" : "posts"}`}
                actions={<FormButtonLink href="/admin/content/posts/new" variant="primary" icon={<Plus aria-hidden="true" />}>Create post</FormButtonLink>}
            />

            {realm === "substo" ? <p className="fm-meta"><Link className="fm-link" href="/admin/content/website">Manage brand website</Link>{substoBase ? ". Your published posts are public." : ". Publish the brand website to make published posts public."}</p> : null}

            {posts.length === 0 ? (
                <EmptyState title="No posts yet" action={<FormButtonLink href="/admin/content/posts/new" variant="primary">Write the first post</FormButtonLink>}>
                    Posts appear on your blog once you publish them.
                </EmptyState>
            ) : <>
                <div className="fm-table-wrap fm-table-wrap--cards">
                    <table className="fm-table">
                        <caption className="fm-sr">Blog posts, with cover, address, publish date, status and actions.</caption>
                        <thead><tr><th scope="col"><span className="fm-sr">Cover</span></th><th scope="col">Title</th><th scope="col">Address</th><th scope="col">Published</th><th scope="col">Status</th><th scope="col"><span className="fm-sr">Actions</span></th></tr></thead>
                        <tbody>
                            {posts.map((post) => <tr key={post.id}>
                                <td>{cover(post)}</td>
                                <td><Link href={`/admin/content/posts/${post.id}`} className="fm-link-strong">{post.title}</Link></td>
                                <td className="fm-meta">/blog/{post.slug}</td>
                                <td className="fm-meta">{post.publishedAt ? <StudioTime value={post.publishedAt} timeZone={timeZone} style="date" /> : "—"}</td>
                                <td>{status(post)}</td>
                                <td>{actions(post)}</td>
                            </tr>)}
                        </tbody>
                    </table>
                </div>
                <ul className="fm-phone-cards" aria-label="Blog posts" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                    {posts.map((post) => <li key={post.id} className="fm-panel">
                        <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-start" }}>
                            {cover(post)}
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <Link href={`/admin/content/posts/${post.id}`} className="fm-link-strong">{post.title}</Link>
                                <p className="fm-meta" style={{ overflowWrap: "anywhere" }}>/blog/{post.slug}</p>
                            </div>
                            {status(post)}
                        </div>
                        {post.publishedAt ? <p className="fm-meta">Published <StudioTime value={post.publishedAt} timeZone={timeZone} style="date" /></p> : null}
                        {actions(post)}
                    </li>)}
                </ul>
            </>}
        </FormPage>
    );
}
