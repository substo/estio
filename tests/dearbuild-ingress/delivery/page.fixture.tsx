import Script from "next/script";
import { headers } from "next/headers";
import { render, scope } from "./store.fixture";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const h = await headers();
  const commitment = h.get("x-fixture-form");
  const owner = scope(h);
  const id = owner && commitment && !Object.keys(await searchParams).length ? render(commitment, owner) : undefined;
  return <main data-render={id}>Saved sources<button>Add source</button>
    {id && <Script src="/receiver.js" />}
  </main>;
}
