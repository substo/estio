"use client";

import { useContext } from "react";
import { FormButtonLink } from "@/components/form/button";
import { onboardingPath } from "@/lib/onboarding/entry";
import { StudioSettings } from "../_components/settings-breadcrumb";

export function BusinessProfileLink() {
  const product = useContext(StudioSettings) ? "studio" : "crm";
  return <FormButtonLink href={`${onboardingPath(product)}?update=1`} variant="secondary">Open business profile</FormButtonLink>;
}
