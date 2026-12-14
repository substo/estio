# Phase 7 consumer checks at ce3bfcf4

## What the current draft Assistant can do

All four [consumer tests](../../lib/studio/knowledge-consumers.test.ts) passed with `node --import tsx --test lib/studio/knowledge-consumers.test.ts`. They cover typed v5 Knowledge arguments, layered results, brief pagination, pinned contracts and the choice between internal and web research.

An additional offline check called [runAgentToolOn](../../lib/studio/agent-tool-core.ts) under AGENT_PROMPT_V5. A synthetic layers function held two same-Location subjects A and B. It honored each supplied subject ID. Both Statements matched the same phrase. Their evidence contained 349 ASCII letters, a light bulb emoji and the qualifier “only before June.” No user data, network, model or database was involved.

| Model's subject argument | Returned items | B present | Complete quote | Well-formed Unicode |
|---|---:|---|---|---|
| A | 1 | No | No | No |
| Omitted or null via the fallback in the tool | 2 | Yes | No | No |
| B | 1 | Yes | No | No |

The test supplied null for the middle case. The [server implementation](../../lib/studio/agent-tools.ts) forwards the model's subject argument. The [research option](../../lib/studio/knowledge-consumer-policy.ts) distinguishes internal and web research. These choices do not pin an individual subject for the whole draft. The existing Location-wide mode permits broader research. This check demonstrates the need for a selected-subject mode. It gives no evidence of a cross-Location disclosure.

The [source SQL](../../prisma/migrations/20261218510000_studio_knowledge_evidence_store/migration.sql) allows up to 450 quote characters. The tool takes 350 UTF-16 units and labels that text as an exact quote. The sample split a surrogate pair and omitted the time condition. The observation had an evidence ID but no revision number. Test an exact, reopenable address and a clear excerpt boundary. Keep qualifiers available to the model. Include repeated quote text, multibyte passages and a newer revision in the test.

## Additional creation control at eb960003

I called [readAgentResult](../../lib/studio/agent-policy.ts) with a synthetic v5 snapshot. Its instruction said “Use Orchard only”. Its observations contained an Orchard limit of six baskets, a Market limit of forty baskets, a linked source passage and an uncitable summary. A proposed Script line used the Market figure. The validator rejected an unknown ID and the summary ID. It accepted no citation, Orchard's unrelated ID, the Market ID and the linked source ID.

This check exercised the existing multi-source validator only. It shows why the selected-subject mode must bind scope at snapshot construction, each tool read, result validation, persistence and application. A prompt alone cannot enforce the choice. Keep non-factual creative directions distinct from a supported factual claim. Test both a real citation to an unrelated fact and a fabricated citation. Keep existing saved jobs on their original contract.

## 7.1 Research, creation and CRM

Extend the [current source workspace](../studio-product-concept.md), [draft tools](../../lib/studio/agent-tools.ts) and [brief worker](../../lib/studio/worker/script-brief.ts). Keep existing internal and explicit web modes. Bind a selected subject to the saved run on the server. Test a script outline and a brief with only its authorized accepted evidence. Check the actual provider payload, every read tool, the saved result and reopened citations. Include attempts to omit or substitute the subject and read an unrelated topic. Check stale evidence, revoked access, earlier draft material, Library links, web results, default business context and pending proposals. Show a gap when evidence is missing.

The [CRM learning store](../../lib/ai/location-learning.ts) supplies both the [coordinator](../../lib/ai/coordinator.ts) and [runtime](../../lib/ai/runtime/engine.ts). Keep current entries. Reuse an approved, scoped read for appropriate CRM staff work. Keep customer-facing context separate. Verify that private Knowledge cannot reach a customer message or a different Location. Do not copy entire subjects into the CRM prompt.

### Staff lookup boundary

The [Coordinator panel](../../app/%28main%29/admin/conversations/_components/coordinator-panel.tsx) offers an existing staff surface in both editions. A compact, on-demand search there can use the effective research reader and reopen exact citations. Require the current account to have CRM and Studio access to the same Location and app. Keep results out of the conversation history, composer, outgoing messages, CRM learning store and model context. The existing Location learning store already feeds the draft prompt at [coordinator.ts](../../lib/ai/coordinator.ts) and [the runtime](../../lib/ai/runtime/engine.ts).

Test a Location switch while a request is pending. A late reply must not populate the new Location. Check the same case for an account switch and a revoked membership. Include an authorized result with a unique marker and verify the marker is absent from both customer draft paths. Keep pending, restricted, expired and future material out of current search.

## 7.2 and 7.3 Public snapshots and isolation

Website owns public pages. The [existing page](../../app/%28public-site%29/%5Bdomain%5D/%5Bslug%5D/page.tsx) resolves a published page and metadata under the site's Location. The [retired public draft migration](../../prisma/migrations/20261218440000_studio_remove_knowledge_public_draft/migration.sql) preserved old drafts for recovery. Keep those drafts private.

Follow [§14.3](../knowledge-v2-architecture.md#143-public-content). Preview the exact selected text, check evidence and require explicit approval against the same revisions. Keep a separate immutable public projection. Read public content and metadata only from approved snapshots. Check approval races, revoked authority, domain and slug collisions, stale private versions, updates, withdrawal, caches and privacy erasure. Keep public rendering independent of live private reads.

## 7.4 Acceptance

Use the same two subjects and a second Location. Give excluded Statements, private source titles, identifiers and quotes distinct synthetic markers. Produce an outline and reopen each supporting citation. Publish a subset on a disposable site. Check the complete anonymous response including metadata, structured data and serialized client data. Change the private version. Check that the signed-in view reports **Public version out of date** and the public content stays identical until fresh approval. Recheck all markers after approval and withdrawal. Never publish real customer material for a test.

## Website integration checks at 61bb3348

Use the [shared Website contract](../shared-website-parity.md). Estio's tenant domain and [Substo's hosted page](../../app/%28substo-site%29/sites/%5BsiteSlug%5D/%5BpageSlug%5D/page.tsx) both call WebsitePageView. They have separate address and authority checks. Both routes also read the page independently for metadata. Include both routes in acceptance. Do not add a second renderer or copy private citation records to the public page.

- Substo's [reader](../../lib/substo-sites/service.ts) checks the published site in its realm. Its route policy accepts only the existing hosted path shapes. Check the published site, connected brand admin and simultaneous Knowledge permissions again on approval. Test the same slug in two brands and an unpublished site.
- Estio's [domain reader](../../lib/public-data.ts) resolves a site before the page query. Check the authoritative Location, host, edition and active address. Test a changed address and the same slug under two domains.
- ContentPage is a mutable page with unique Location and slug. The [Website actions](../../app/%28main%29/admin/content/actions.ts) can save and delete pages. Test a collision with an unpublished draft too. Neither ordinary editor saves nor a stale preview can approve a changed selection. Keep the approved version, public fields and private evidence links separate.
- A normal correction must leave approved public content stable. Test withdrawal and the [erasure command and restore path](../../prisma/migrations/20261219236000_knowledge_v2_erasure_command/migration.sql) independently. Ensure a restore cannot reintroduce erased material. Use disposable data only.

The existing 21 tests passed with an empty environment apart from local execution paths and locale. These are controls for Website behavior before adding Knowledge publication.

```sh
node --import tsx --test lib/substo-sites/{policy,request}.test.ts lib/website/{action-authority,hosted-content,settings}.test.ts lib/website/shared-rendering.test.tsx lib/public-site-domains/hostname.test.ts
```

## Disposable Website database control at 49866994

The Studio routing fixture uses a reduced public schema. Its Location table has six columns and it lacks ContentPage. For the publication tests, use the actual Prisma definitions for the relevant Website tables and Location fields in the synthetic setup. Keep these out of production migrations. The existing public domain table maps to `public_site_domains`.

I generated SQL from the current Prisma schema offline. I added the Website columns, ContentPage, the public domain registry, related types, indexes and foreign keys to the disposable Studio database. Two synthetic Substo Locations could each reserve the slug `orchard`. A second page in the first Location failed the unique constraint even though its existing page was unpublished. The transaction rolled back. This establishes the existing collision rule before snapshot publication.
