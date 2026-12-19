import { FormButtonLink } from "@/components/form/button";
import { notFound } from "next/navigation";
import { FormPage } from "@/components/form/content";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import db from "@/lib/db";
import { ContentHead } from "../../_components/content-head";
import { PostForm } from "../_components/post-form";

export default async function PostEditor(props: { params: Promise<{ id: string }> }) {
    const params = await props.params;
    const { location, role } = await resolveActiveLocation();

    if (!location) return null;
    const orgId = location.id;
    let post = null;
    if (params.id !== "new") {
        post = await db.blogPost.findFirst({ where: { id: params.id, locationId: orgId } });
        if (!post) notFound();
    }

    return (
        <FormPage width="form" frame={false}>
            <ContentHead crumbs={[{ label: "Blog posts", href: "/admin/content/posts" }, { label: post ? post.title : "New post" }]} title={post ? "Edit post" : "New post"}
                actions={post && <FormButtonLink href={`/admin/content/posts/${post.id}/preview`} target="_blank" rel="noopener noreferrer" variant="surface">Preview saved post</FormButtonLink>} />
            <PostForm initialData={post} locationId={orgId} realm={location.authRealm} canCreateRedirect={role === "ADMIN"} />
        </FormPage>
    );
}
