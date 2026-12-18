/** Only Supavisor's transaction endpoint needs Prisma's pooler compatibility mode. */
export function databaseUrl(raw: string, localOnly = false) {
  const url = new URL(raw);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid PostgreSQL connection");
  if (localOnly && (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      || url.searchParams.getAll("host").some(host => !host.startsWith("/"))
      || url.pathname === "/estio")) {
    throw new Error("Development and tests require an isolated local database");
  }
  if (url.hostname.endsWith(".pooler.supabase.com") && url.port === "6543" && !url.searchParams.has("pgbouncer")) {
    url.searchParams.set("pgbouncer", "true");
    return url.toString();
  }
  return raw;
}
