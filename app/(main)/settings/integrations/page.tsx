import { redirect } from "next/navigation";

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  redirect(from === "crm" || from === "studio" ? `/settings/connections?from=${from}` : "/settings/connections");
}
