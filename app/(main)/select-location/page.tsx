import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { redirect } from "next/navigation";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { FormScope } from "@/components/form";
import { LocationSelectionForm } from "./location-selection-form";

export default async function SelectLocationPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const realm = await getRequestAuthRealm();
  const vocabulary = crmVocabulary(realm);
  const resolution = await resolveActiveLocation();
  if (resolution.status === "unauthenticated") redirect("/sign-in");
  if (resolution.status === "authorized") redirect("/admin");

  if (resolution.locationCount === 0) {
    return (
      <FormScope>
        <main className="fm-center">
          <section className="fm-card-flat" aria-labelledby="no-access-title">
            <h1 id="no-access-title" className="fm-h2">No {vocabulary.tenant} access</h1>
            <p className="fm-body">You do not have access to an active {vocabulary.tenant}. Ask an administrator to invite you, then reload this page.</p>
          </section>
        </main>
      </FormScope>
    );
  }
  const params = await searchParams;
  return (
    <FormScope>
      <main className="fm-center">
        <section className="fm-card-flat" aria-labelledby="choose-title">
          <div className="grid gap-1">
            <h1 id="choose-title" className="fm-h2">{vocabulary.chooseTenant}</h1>
            <p className="fm-meta">Select the {vocabulary.tenant} you want to open.</p>
          </div>
          <LocationSelectionForm realm={realm} locations={resolution.availableLocations} hasAccessError={params.error === "access"} />
        </section>
      </main>
    </FormScope>
  );
}
