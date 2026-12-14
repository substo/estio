# Phase 4 source baseline

Tested fe2779b8 with synthetic data and injected web responses. No external service, production source, CLI provider or private data was used.

The existing [watch tests](../../lib/studio/knowledge-watches.test.ts) and [import handoff tests](../../lib/studio/worker/import-knowledge.test.ts) passed 9/9 with a dummy DATABASE_URL and tsx --conditions=react-server --test. The worker imports require server resolution and a placeholder URL even when the database is a stub.

The following extra cases reproduce gaps in [web source collection](../../lib/studio/knowledge-watches-web.ts).

- Seed 200 known /docs/000 through /docs/199 URLs. Offer /docs/new from every HTML page and an optional root sitemap. Allow every URL in robots. Carry the returned cursor and frontier into the next call for 16 checks. The collector read 400 pages and 200 distinct URLs. It never visited the sitemap and never queued the new link. Known URLs consume the entire discovery set before the collector checks new links. Keep bounded work per run and prove eventual discovery after saturation.
- Offer an RSS entry pointing to known /docs/001 with a newer publication date. Give the page revised text. The collector read only the feed, never requested the page and returned no partial failure. Check the version even when identity stays the same. Prevent repeat learning when the normalized content is unchanged. Include Atom and feed metadata changes.

The existing scripts/test-studio-knowledge-watches.sh delegates to scripts/test-studio-ai-routing.sh. Run the latter once when both are needed. The script scripts/test-studio-import-priority.sh provides a separate import fixture. Keep live evaluation flags off.
