# Phase 5.6 coding agent reader

The candidate adds a personal, read-only grant to Knowledge subject settings. A Location admin can create, rotate, or revoke one grant per subject. Each grant lasts 24 hours. Issuance returns the token once. PostgreSQL stores its SHA-256 digest and binds it to the account, membership, edition, Location, and subject. Current membership, admin access, grant validity, and citation visibility govern each read.

The stdio MCP adapter sends four bounded requests over the first-party HTTP endpoint. Overview and topic reads return topic navigation and approved Statements supported by visible citations. Search reuses the shared lexical reader and selects decisions and attributed reasons. Exact citations reuse the historical resolver, including retained quotes and verified positions. The external reader excludes restricted citations and hides Statements when any of their saved citations are unavailable. It serves approved Statement text in place of generated overviews whose source visibility it cannot verify. The legacy feature-card pilot stays disabled.

The [operator setup](../knowledge-reader.md#connect-a-coding-agent) describes the private token file. No database settings reach the MCP client. The evaluation launcher passes only its allowlisted environment and MCP connection settings. Earlier event captures still replay locally.

## Verification

- PostgreSQL 17.10 and pgvector 0.8.0 on a disposable copy of the Studio test cluster. Applied the remaining Phase 5 migrations and the new forward migration. The existing project Ollama SQL assertions passed on synthetic data.
- The [transport test](../../studio/tests/knowledge-coding-reader.test.ts) drove the real stdio client through loopback HTTP, the Next route handler, and the PostgreSQL readers. Two grants read concurrently. Wrong editions, subjects, Locations, and revisions returned no content. The checks covered missing credentials, prohibited tools and scope fields, concurrent issuance, admin demotion, membership removal, rotation, revocation, expiry, restricted topics and sources, and the saved quote after original removal. HTTP requests carried the grant only in the Authorization header.
- The [evaluation test](../../studio/tests/knowledge-coding-eval.test.ts) used a fake launcher. It checked the child's arguments, configuration, prompt, and environment for synthetic database and bearer sentinels. Both replay contracts passed. The Phase 2 disposable scoring output matched the previous command byte for byte.
- The [browser fixture](../../studio/tests/knowledge-coding-browser.test.ts) used Chrome with the application dialog components and Tailwind styles at 390 × 844 and 1280 × 800. It exercised keyboard opening, focus containment and return, failure, pending and success states, one-time token display, rotation, and revocation. The fixture mocked the browser's server action. The transport test separately exercised the action with mocked sign-in and real SQL.
- Changed-module TypeScript and diff checks passed. The host routing suite covered the bearer route's first-party boundary.

The checkout stays active. Phase integration owns the tracker, full build and routing run, signed-in acceptance, and rollback rehearsal. The checks used no live provider, production data, or deployed services.
