# Knowledge v2 Phase 7 integration

14 December 2026. Release base `9812e3572072eabc720d2d2047e5ba6e468b7804`. Production guard reported `da9a59c1eb5d25f4c8d41be46358830969dbebc9` on green.

## Integration checks

- The combined diff passed Git whitespace checks. All 29 pending migrations were additions. Fix `15bc099b` updated the existing saved-evidence screen fixtures for the route's new search parameters. All 58 Knowledge screen tests passed after the fix.
- 152 focused checks passed across Website privacy and ordinary pages, CRM staff access, Studio creation, provider routing, device capabilities and release boundaries. Both public layout tests excluded private markers from HTML, metadata and React Flight. [Website privacy evidence](knowledge-v2-phase73-website-privacy.md)
- The complete [Studio AI routing suite](../../scripts/test-studio-ai-routing.sh) passed on disposable PostgreSQL 17.10 and pgvector 0.8.0. All 133 TypeScript tests passed. Final-schema SQL covered publication and withdrawal, exact saved citations, separate account and Location access, private draft stability, erasure replay and ordinary Website data.
- `npm run build` passed on clean commit `15bc099b4fd82c957b6c9e4867867d23f890e894`. Build `1LWkQoNiofSSOqCAoM-T5` generated 110 static pages with release public configuration and loopback database placeholders. The app manifest contained the publication review, both public page and sitemap paths, CRM lookup and the Assistant subject-creation endpoint. Each uses request-time rendering.
- Whole-project TypeScript reported 354 source diagnostics versus 361 at production and release base. Generated diagnostics stayed at eight. The release base comparison found no new diagnostic messages. Production had no new source file and code pairs. Ten message fingerprints differed in the separate SIMRelay sources. The existing `ComposerAiDraftFeedback` TS2322 in `conversation-interface.tsx` kept the exact diagnostic message from the release base.

The local Next.js HTTP fixture passed Substo approved and ordinary pages, a private draft update, pending and withdrawn pages, wrong host, sitemap and method rejection. Approved responses excluded private markers. The public page and sitemap responses used `Cache-Control: no-store`. Estio's built middleware reached the synthetic resolver and issued the tenant rewrite. The local Next.js proxy reset that request. Estio's page, metadata, Flight and sitemap adapter checks passed with fixture boundaries. Signed-in access and live Caddy and Cloudflare cache behavior remain open.

## Production rollback rehearsal

The ledger had 246 rows, zero unfinished entries and a matching checksum for migration `20261219240000`. The rehearsal applied all 29 pending migrations in order, from `20261219241000` through `20261219267000`. It included `20261219259500` and `20261219266700`. Studio had zero running jobs before the batch and under its NOWAIT lock. The transaction used two-second lock and ten-second statement limits.

The first batch returned without a SQLSTATE. A fresh connection confirmed rollback. The second batch finished all migrations and explicitly rolled back. Fresh verification matched the original Studio schema, relevant Website catalog and privileges, ledger, data and all 431 citations. The full retry took 6.05 seconds. The seven unpublished Website pages and the full ContentPage and domain table fingerprints matched.

The migrated schema denied direct access to five Phase 7 tables for anonymous, authenticated and service roles. Only the service role among those roles could execute the checked endpoints. The new ContentPage trigger protected reservations and accepted an ordinary update on a synthetic temporary table. Both publication projections were empty. The erasure readiness check stayed inactive.

## Companion continuity and handoff

The build checkout and companion home use the same APFS volume. The applied disk floor was 10 decimal GB. The prebuild check required 22,884,901,888 free bytes on both paths. Cache review ran from the canonical checkout. Reclaiming the superseded task build's verified idle compiler cache recovered 3,774,636,032 bytes. Its compiled output remains staged. The Phase 6 preview is at `/private/tmp/estio-phase7-gate.UlBks0/phase6-next`.

| Sample (UTC+02) | Build volume free bytes | Companion volume free bytes |
| --- | ---: | ---: |
| Before build, 22:22:44 | 25,343,115,264 | 25,343,115,264 |
| Least free space, 22:26:57 | 19,044,208,640 | 19,044,208,640 |
| After build, 22:28:23 | 20,571,799,552 | 20,571,799,552 |

Both editions reported zero outstanding Studio paid holds and zero settlements in the preceding hour in the sampled intervals. Estio had no paired device. Substo kept the same Companion 77 process, with Setup 14 applied and processing on. Its reports showed 25.4, 24.8, 20.2 and 20.6 GB free. Drain 77 before migration. Roll out the server and API before starting 84. Verify its fresh heartbeat and the project, maintenance and subject-creation capabilities. The subject-creation picker and lease guard require `subjectCreationVersion: 1`. A disposable wrapper check kept the legacy contract available to 77. It denied and released an incompatible lease, and admitted the pinned synthetic evidence on 84. Keep the coordinated upgrade on hold while the changed-version Claude probe remains disallowed.

The active checkout stays in service for the orchestrator. The evidence commit changes documentation only. Deployment and the companion upgrade remain open. No provider calls ran for this integration.
