# Phase 7 Estio sitemap verification

14 December 2026. Release base `c90703db96fd06993eb7f37dde9350cbe96ca223`. The built Estio sitemap failed because Next.js 15.5.10 passes an ID to the metadata sitemap function. That function expected tenant route parameters. Commit `338c9965b37af825598ad6b7613875312e1355c7` gives the existing `/sitemap.xml` address an App Router GET handler.

The handler checks the request host against the route domain and the resolved canonical Location. It returns XML with `Cache-Control: no-store`. The sitemap retains its home, property search and published property URLs. It lists only approved Knowledge snapshots at the current address. [Route](../../app/(public-site)/%5Bdomain%5D/sitemap.xml/route.ts)

## Verification

- All 44 focused Website, domain and public tenant tests passed. Seven public tenant tests also passed on disposable PostgreSQL. The route regression calls the exported GET handler with a Request and awaited route parameters. [Website tests](../../lib/website/knowledge-publication.test.tsx)
- A separate Substo design-write test failed its contact-email assertion. Six other tests in that suite passed. The fixture saves Website settings with no email after saving the design. The existing settings service clears the email on that save. Both files match the release base.
- `npm run build` passed on the clean implementation commit. Build `Nm83Cd18LygJ2JhYfmP_9` contains both sitemap and page handlers as request-time routes.
- All 32 HTTP cases passed against the compiled app and disposable data on loopback. Ten XML responses had the expected URLs, content type and no-store header. Both editions withheld pending and withdrawn pages. Private edits preserved the approved page and sitemap listing. Approving new content updated the page at the same address. Ordinary pages stayed available. Wrong hosts returned 404, and private markers stayed out of every response.
- TypeScript reported zero diagnostics in the changed modules and generated sitemap route types. The integration baseline and candidate each had 354 source and eight generated diagnostics, with zero new source messages. Git whitespace checks passed.
- All 270 reviewed Prisma and Studio SQL files matched `c90703db` by SHA-256. The digest of the file manifest is `e107fb25a8a30ddc9872469ebf411221d75831e1301fd3fcb24d1c49b579c326`. The prior rollback rehearsal of all 29 pending migrations covers the same inputs. [Integration evidence](knowledge-v2-phase7-integration.md)

## Companion continuity

The build and companion paths share one volume. The applied reserve was 10 decimal GB. The prebuild check required 22,884,901,888 free bytes on both paths. The canonical cache review found enough free space before the build. Timestamped `df -k` samples gave the following values.

| Sample (UTC+02) | Build path free bytes | Companion path free bytes |
| --- | ---: | ---: |
| Before build, 22:37:03 | 26,489,610,240 | 26,489,610,240 |
| Least free space, 22:40:43 | 18,871,963,648 | 18,871,963,648 |
| After build, 22:42:07 | 20,400,386,048 | 20,400,386,048 |

Both editions reported zero outstanding paid holds and zero settlements in the preceding hour in all three read-only samples. Estio reported no pairing. Substo reported the same Companion 77 process with Setup 14 and processing on. The prior Phase 7 preview remains staged at `/private/tmp/estio-phase7-sitemap.cRtEu5/previous-phase7-next`. The verified build remains in the active checkout. Deployment and signed-in acceptance remain with the release owner.
