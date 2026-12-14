# Phase 7.3 Website privacy verification

The shared Website shell sent the full public site configuration and Location row to the client footer. An offline check at `6a03313e` found both synthetic private markers in its props. The same check now finds the public footer bio and neither marker.

Estio selects the Location ID, name and domain. Its Website adapter reads Website layout and the Business profile. The shared shell sends explicit header and footer props, including projections for the logo, contact fields and nested links. Ordinary Website blocks and the Estio homepage hero receive their required configuration fields. The Estio sitemap now applies the same Knowledge host check as its page route. Substo approval looks up the role with the local user ID and passes the realm-specific Clerk ID to Studio.

- 33 focused tests passed. The full Estio and Substo layout and page tests ran the public adapters against synthetic records. They checked production React Flight, rendered HTML and metadata, public branding and links, ordinary pages, wrong hosts and slugs, address changes and withdrawal. Changing the private draft marker left the rendered approved page and metadata unchanged. [Website tests](../../lib/website/knowledge-publication.test.tsx)
- The sitemap tests checked dynamic rendering for both editions and the Substo `no-store` response header. The fixture changed address and withdrawal state between calls. [Website tests](../../lib/website/knowledge-publication.test.tsx)
- Disposable PG17 and pgvector assertions passed, including explicit approval, stable snapshots after private revisions, active-address checks, access revocation, withdrawal and erasure replay. [SQL assertions](../../studio/tests/knowledge-phase7-website-assertions.sql)
- TypeScript passed for 29 entry files, including the changed code and the callers of `getSiteConfig`. The diff check against `9812e357` passed.

The route tests used fake database, authentication and request boundaries. The production-mode Flight renderer captured client props from both real layouts. SQL verification ran separately in the disposable database. Actual Next.js HTTP routing and cache headers, Caddy and Cloudflare behavior, signed-in acceptance and the full build remain part of owner integration. All records and markers were synthetic.
