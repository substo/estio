import { auth } from "@clerk/nextjs/server";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { FormScope } from "@/components/form";
import { getStudioShellData } from "../_components/studio-shell-data";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { prepareCurrentSubstoUser } from "@/lib/locations/substo-locations";
import { openEstioStudioLocation, openSubstoLocationStudioAction } from "../actions";

export const dynamic = "force-dynamic";

async function StudioWorkspaceSelector({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; choose?: string }>;
}) {
  const host = (await headers()).get("host");
  const brand = resolveHostBrand(host, getHostBrandConfig());
  const params = await searchParams;
  if (brand === "substo") {
    const { userId } = await auth();
    if (!userId) redirect("/sign-in?redirect_url=%2Fstudio");
    let prepared: Awaited<ReturnType<typeof prepareCurrentSubstoUser>>;
    try {
      prepared = await prepareCurrentSubstoUser();
    } catch (error) {
      console.error("[Substo] Brand setup failed", error);
      return <SubstoSetupError />;
    }
    if (!prepared) return <SubstoSetupError reason="verified-email" />;
    const { locations } = prepared;

    const active = await resolveActiveLocation();
    // The validated active tenant, including a sole membership, wins on ordinary entry.
    if (active.location && !params.choose && !params.error) {
      redirect(`/studio`);
    }

    return (
      <FormScope>
        <main className="fm-page">
          <header className="grid gap-2">
            <h1 className="fm-title">Choose a brand</h1>
            <p className="fm-lead">Each brand has its own team, CRM and Studio content.</p>
          </header>

          {params.error === "access" ? <p role="alert" className="fm-note">You no longer have access to that brand.</p> : null}
          {locations.length > 0 ? (
            <section className="grid gap-3 sm:grid-cols-2" aria-label="Your brands">
              {locations.map((item) => (
                <form key={item.id} action={openSubstoLocationStudioAction}>
                  <input type="hidden" name="brandId" value={item.id} />
                  <button type="submit" className="fm-tile fm-tile--link w-full cursor-pointer border-0 text-left">
                    <span className="fm-h3">{item.name}</span>
                    <span className="fm-meta">{item.role === "ADMIN" ? "Admin" : "Member"}</span>
                  </button>
                </form>
              ))}
            </section>
          ) : (
            <section className="fm-empty" aria-label="No brands">
              <h2 className="fm-h3">You do not have access to a brand</h2>
              <p className="fm-body">Ask a brand administrator to invite you.</p>
            </section>
          )}
        </main>
      </FormScope>
    );
  }

  if (brand !== "estio") notFound();
  const resolution = await resolveActiveLocation();
  if (resolution.status === "unauthenticated") redirect("/sign-in?redirect_url=%2Fstudio");
  if (resolution.location && !params.choose && !params.error) {
    redirect(`/studio`);
  }
  const { actor } = await auth();
  const availableLocations = actor
    ? resolution.availableLocations.filter((location) => location.id === resolution.location?.id)
    : resolution.availableLocations;

  return (
    <FormScope>
      <main className="fm-page">
        <header className="grid gap-2">
          <p className="fm-eyebrow">Estio Studio</p>
          <h1 className="fm-title">Choose a location</h1>
          <p className="fm-lead">Studio access follows your Estio team access for each location.</p>
        </header>

        {params.error === "access" ? <p role="alert" className="fm-note">You no longer have access to that location.</p> : null}
        {availableLocations.length > 0 ? (
          <section className="grid gap-3 sm:grid-cols-2" aria-label="Locations you can access">
            {availableLocations.map((location) => (
              <form key={location.id} action={openEstioStudioLocation}>
                <input type="hidden" name="locationId" value={location.id} />
                <button type="submit" className="fm-tile fm-tile--link w-full cursor-pointer border-0 text-left">
                  <span className="fm-h3">{location.name || "Unnamed location"}</span>
                  <span className="fm-meta">Open this location’s Studio</span>
                </button>
              </form>
            ))}
          </section>
        ) : (
          <section className="fm-empty" aria-label="No locations">
            <h2 className="fm-h3">No active location</h2>
            <p className="fm-body">You do not have access to an active Estio location. Ask a location administrator to invite you.</p>
          </section>
        )}
      </main>
    </FormScope>
  );
}

function SubstoSetupError({ reason }: { reason?: "verified-email" }) {
  return (
    <FormScope>
      <main className="fm-center">
        <section className="fm-card-flat" aria-labelledby="setup-error-title">
          <h1 id="setup-error-title" className="fm-h2">We couldn&apos;t open your brand</h1>
          <p className="fm-body">
            {reason === "verified-email"
              ? "Verify your email address in your account settings, then reload this page."
              : "Something went wrong while setting up your brand. Reload the page to try again."}
          </p>
        </section>
      </main>
    </FormScope>
  );
}

export default async function StudioPage(props: { searchParams: Promise<{ error?: string; choose?: string }> }) {
  const content = await StudioWorkspaceSelector(props);
  const shell = await getStudioShellData();
  return shell ? <AppShell product="studio" {...shell}>{content}</AppShell> : content;
}
