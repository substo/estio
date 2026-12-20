# DearBuild 1.2 local acceptance

The task started from `bff199e22275f3ef19ba46ae3431ef68fb824f7b` on `t3/dearbuild-entry-routes`. This is a local candidate for [task 1.2](../dearbuild-implementation-plan.md).

## Route inventory

| Entry | Destination | Access and behavior |
| --- | --- | --- |
| Platform overview | `/dearbuild` | Open DearBuild replaces Open Build. Health, backups and Location controls stay on Platform. |
| `/admin/platform/build` | `/dearbuild` | Authenticated 307. The browser keeps the fragment. The page opens Product work by ID. |
| `/admin/platform/build/design` | `/dearbuild/design` | Authenticated 307. The browser keeps the section link. |
| Workspace and Design | Each other and `/admin/platform` | Form links outside the CRM layout. No active Location is required for DearBuild. |
| `/api/build` | Existing GET and POST | Each request checks the host and the Estio administrator. POST retains the origin check. |
| `/api/build/worker` and `/api/build/external` | Existing POST handlers | Require the Estio host and the existing worker bearer. No authorization change to jobs or approvals. |

## Local results

The following commands passed 90 tests and one additional route test.

```sh
node_modules/.bin/tsx --test --test-concurrency=3 lib/build/{access,build,design-system,external,story}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts lib/website-redirects/{editor-path,policy}.test.ts lib/website/{action-authority.test.ts,knowledge-publication.test.tsx} components/app-shell/app-shell.test.ts
node_modules/.bin/tsx --test --test-name-pattern=DearBuild lib/build/experience.test.ts
```

- Middleware sent signed-out Estio page requests to sign-in. It rejected tenant and Substo requests before website lookup or redirect. Unknown descendants and encoded aliases returned 404.
- Direct handler fixtures used the real platform gate with synthetic Clerk identities, request headers and database responses. Anonymous, impersonated, mismatched and non-platform accounts received no page, redirect or operator data. A valid administrator opened both pages and passed the operator checks. Cross-origin writes failed.
- The wider suite replaced the five named Build files with `lib/build/*.test.ts` and set `DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture` for Prisma initialization. It passed 130 of 131 tests. The original Settings assertion in `lib/build/experience.test.ts` expects CRM. The implementation returns Account & onboarding. Running the two unchanged experience files from the starting revision in isolation reproduced the failure. Task 1.2 leaves that classification unchanged.
- Strict TypeScript passed for the changed modules, tests and imports. The linked Prisma client lacked WebsiteRedirect. The check used a disposable client generated with `--no-engine` from this checkout's schema and a local TypeScript path override. The shared client stayed unchanged.

## Browser fixtures

Headless Chrome ran the real Workspace, Design, Form CSS and legacy redirect handlers on loopback. The fixture supplied synthetic operator access, local data and a router stub. It accepted only GET requests. It used no live Next server or account.

| Check | 1440 × 900 | 390 × 844 |
| --- | --- | --- |
| Empty, populated with a long conversation title, filtered empty, clear filters | Pass | Pass |
| Repeated query parameters and encoded external work fragment through a 307, hidden Done record expanded | Pass | Pass |
| Same-page record change and malformed fragment | Pass | Pass |
| Design with and without a recorded system, legacy section fragment, return to Workspace | Pass | Pass |
| Keyboard navigation, Settings disclosure, Talk initial focus, Tab and Shift+Tab containment, Escape and focus return | Pass | Pass |
| Document width in all measured states | 1440 px | 390 px |

## Public paths and release limits

The baseline had no DearBuild matches in tracked app routes, public files, libraries, seeds, schema or Next configuration. Synthetic checks covered builder rewrites, public redirect rules, page editing and website publication previews. A blog post at `/blog/dearbuild` and a separate `/dearbuild-news` page remain valid.

Production page and redirect records were outside this run. An authorized release check can count existing conflicts without returning customer data. A nonzero count needs review before cutover. The route change preserves stored pages and rules.

```sql
SELECT count(*) AS page_conflicts FROM public."ContentPage"
WHERE lower(slug) = 'dearbuild';

SELECT count(*) AS redirect_conflicts FROM public."WebsiteRedirect"
WHERE source ~* '^/dearbuild(/|$)'
   OR destination ~* '^(https?://[^/]+)?/dearbuild([/?#]|$)';
```

No full build, production access, authenticated live acceptance, service change, provider call or deployment occurred. Worker status remains task 1.4.
