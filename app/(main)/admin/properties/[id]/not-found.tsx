import Link from "next/link";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";

/** A property that does not exist, or that belongs to another Location. */
export default function PropertyNotFound() {
  return (
    <FormPage width="narrow">
      <EmptyState
        title="We could not find that property"
        action={<Link href="/admin/properties" className={formButtonClass({ variant: "primary" })}>Back to properties</Link>}
      >
        It may have been deleted, or it belongs to another Location. Check the address, or open the property from the list.
      </EmptyState>
    </FormPage>
  );
}
