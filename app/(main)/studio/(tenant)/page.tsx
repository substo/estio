import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { studioRouteParams } from "@/lib/studio/route-context";
import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getStudioAccess } from "@/lib/studio/access";
import { listStudioLibrary } from "@/lib/studio/library";
import { onboardingLandingFor } from "@/lib/onboarding/auto-open";
import { LibraryCards } from "../_components/library-cards";
import { LibraryAddDialog } from "../_components/library-add-dialog";
import { EmptyState, FormPage } from "@/components/form/content";

export const dynamic = "force-dynamic";

const areas = [
  { href: "/studio/library", label: "Research library", hint: "Sources, channels, notes" },
  { href: "/studio/content", label: "Content pipeline", hint: "Ideas to review" },
  { href: "/studio/knowledge", label: "Knowledge", hint: "Cited findings" },
  { href: "/settings/automation", label: "Automation", hint: "Pacing and schedules" },
];

export default async function StudioWorkspacePage({ params }: { params: Promise<{}> }) {
  const { locationId } = await studioRouteParams(params);
  const { userId } = await auth();
  if (!userId) redirect("/sign-in?redirect_url=%2Fstudio");
  const access = await getStudioAccess(locationId);
  if (!access) notFound();
  const onboarding = access.role === "ADMIN" ? await onboardingLandingFor(locationId, "studio") : null;
  if (onboarding?.redirect) redirect(onboarding.redirect);

  const library = await listStudioLibrary(locationId, 0, { kind: "reference" }).catch(() => null);
  const recent = library?.records.slice(0, 6) ?? [];
  return (
    <FormPage width="page">
      <StudioPageHeader><div className="fm-page-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="fm-title fm-title--compact">{access.locationName}</h1>
        </div>
        {recent.length ? <LibraryAddDialog key={locationId} locationId={locationId} /> : null}
      </div></StudioPageHeader>
      {onboarding && <nav aria-label="Business setup" className="fm-decision">
        <Link className="fm-btn fm-btn--sm" href={onboarding.href}>{onboarding.label}</Link>
        {onboarding.list && <Link className="fm-link" href={onboarding.list}>{onboarding.collection}</Link>}
      </nav>}
      <nav aria-label="Studio areas" className="fm-chips">{areas.map(area => <Link key={area.href} href={area.href} className="fm-chip" title={area.hint}>{area.label}</Link>)}</nav>
      {library === null ? <p role="status" className="fm-panel fm-body">Recent sources could not load. Reload the page, or open the research library.</p>
        : recent.length ? <section aria-label="Recent sources" style={{ display: "grid", gap: "0.75rem" }}><div className="fm-split"><h2 className="fm-h3">Recent sources</h2><Link href="/studio/library" className="fm-link">Open research library</Link></div><LibraryCards records={recent} /></section>
        : <EmptyState title="Start your research collection" action={<LibraryAddDialog key={`${locationId}-empty`} locationId={locationId} empty />}>Add a video link or post. Then watch it, transcribe it on your Mac and talk through your reaction with the assistant.</EmptyState>}
    </FormPage>
  );
}
