# DearBuild 2.7e3b · Owner lookup after restore

## Reproduce

Run these commands from the task checkout on macOS with Node 26, PostgreSQL 17 and local Chrome.

```sh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 15 python3 tests/dearbuild-review-runtime/run.py --lookup-journey
```

The [runner](../../tests/dearbuild-review-runtime/run.py) archives the Git index. Stage test changes first. It copies Prisma from canonical dependencies and checks the private paths before validation and generation. Require exit zero, focused strict TypeScript success and zero skipped tests.

## Evidence

On 20 December 2026, staged tree `68ddf948` passed focused strict TypeScript and all 40 tests with zero skips. The count includes parent tests and the existing owner journeys. Only this note changed afterward. Prisma 6.19.2 retained its existing required-field `SetNull` warning.

The [journey](../../app/(main)/dearbuild/owner-lookup-journey.browser.test.ts) restores a full dump of the disposable Build database into a fresh database on a private socket. Offline Chrome mounts Workspace at 390 × 844 and 1440 × 844. The fixture supplies synthetic Clerk and Estio request headers. It passes browser requests through middleware and the actual Build, Product link and Product memory handlers in process.

**Add source** opened **Import video** at Product revision 3. Both editions kept the question “What should happen if I add the same video URL twice?” Each preview used the selected feature. Overview and preview agreed on one rule and reason.

| Edition | Decision | Reason | Original feedback |
| --- | --- | --- | --- |
| Estio | 4 · Reuse the existing source for a duplicate URL. Preserve human notes. | Keep human notes intact. | `estio-feedback` 1 |
| Substo | 2 · Create a separate source for each import of a duplicate URL. | First decision | `substo-feedback` 1 |

Both citations opened the exact record and revision. Only Estio history showed the pending edit at revision 5. Each complete visit made 12 reads. Keyboard shortcuts and 61 seconds of simulated idle time per edition produced no requests. The test compared all fixture tables after restore and each edition. No message, task, approval, control row or archive change appeared.

Separate write probes returned 403. A late Estio preview could not replace Substo guidance. After membership revocation, the next preview returned 403. The view cleared and ignored a delayed successful history reply. The test compared records separately before and after the deliberate revocation.

## Limits

Keep the trial disabled. This run excludes live authentication, serving permissions, workers, providers, Caddy, a full build and deployment. The [runtime rehearsal](owner-lookup-runtime.md) covers the proxy separately. The [reader check](owner-reader-restore.md) found an incompatible older reader. No intended fallback binary was supplied or verified.

## Integrated repeat

On 20 December, the local integration at `9569fd08` passed the same 40 tests with zero skips. Focused strict TypeScript and whitespace checks passed. This repeat includes the routing changes. The test used the real handlers in process with synthetic sign-in.

The decisions and citations survived restore. The question stayed in the browser when the owner switched editions. The preview kept release status and open work unknown. Each edition visit left the stored records unchanged. Revoking membership denied the next preview and cleared the interface. The browser does not poll for revocation while idle.
