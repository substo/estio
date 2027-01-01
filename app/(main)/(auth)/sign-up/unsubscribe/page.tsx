import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { unsubscribe } from "@/lib/access/launch";

async function app() {
  const realm = resolveHostBrand((await headers()).get("host"), getHostBrandConfig());
  if (realm === "tenant") notFound();
  return realm;
}
async function stop(data: FormData) {
  "use server";
  await unsubscribe(await app(), String(data.get("token") || ""));
  redirect("/sign-up/unsubscribe?submitted=1");
}
export default async function Unsubscribe({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; submitted?: string }>;
}) {
  const realm = await app();
  const { token, submitted } = await searchParams;
  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <h1 className="text-xl font-semibold">
        {realm === "estio" ? "Estio" : "Substo"} email preferences
      </h1>
      {submitted === "1" ? (
        <p role="status">If this link is valid, marketing emails have stopped.</p>
      ) : token ? (
        <form action={stop}>
          <input type="hidden" name="token" value={token} />
          <button className="rounded-lg bg-black px-4 py-2 text-white">
            Unsubscribe from marketing
          </button>
        </form>
      ) : (
        <p>Open the unsubscribe link in your email.</p>
      )}
      <p>Access and account messages will continue.</p>
    </main>
  );
}
