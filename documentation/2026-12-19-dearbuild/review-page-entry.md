# DearBuild 3.2c2b3 — Initial Library document

**Local candidate only. Keep Review disabled.** Branch `t3/dearbuild-review-page-entry` started at `64b33b5e104f3de4680e719d71216ed80a7771ab`. Neither application setting alone nor both settings together can open the page path on stock Next. The [existing POST](review-endpoint.md) has its own gate. Leave both settings unset.

## Required ingress work before activation

Next 15.5.10 can normalize a path, remove internal query parameters and temporarily remove Flight headers before middleware. A page cannot reconstruct an empty query delimiter, a prior rewrite or the original method. No trusted raw request evidence is available in this checkout.

1. Inspect the original request **before** normalization at the first trusted hop. Require direct HTTPS, exact authority `estio.co`, method `GET` and raw origin-form target exactly `/dearbuild` or `/studio/library`. Exclude alternate spellings, escaped segments, dot segments, trailing slashes, every query delimiter, redirects, rewrites, actions, RSC, prefetch and internal subrequests. Inspect duplicate fields before merging. Reject ambiguous forwarding and identity overrides.
2. Strip external forwarding, Clerk internals, middleware controls, `x-estio-initial-document` and aliases on all paths. Exclude such requests from Review. Reconstruct the verified host and protocol. Ensure both server ports accept traffic only through the trusted path. Preserve the original document classification through any intermediary over a trusted, request-bound channel. Never derive it from a caller-supplied header.
3. A future trusted Next adapter must attach a data property keyed by `Symbol.for("estio.verified-document.v1")` to **that middleware NextRequest**. Its exact value must be `GET https://estio.co/dearbuild` or `GET https://estio.co/studio/library`. Only the [offline fixture](../../lib/build/review-page-entry.db.test.ts) supplies it today. A proxy header alone cannot do this. A missing, different or unverifiable observation leaves the ordinary page in place.
4. Verify the [middleware](../../middleware.ts) runs on every route to either page. The [document check](../../lib/auth/review-document.ts) rechecks the method, full URL and [navigation metadata](../../lib/auth/review-navigation.ts). Only a normal continuation or Clerk rewrite to the identical URL can receive the internal request marker. Preserve Clerk's complete request overrides. Verify that Next consumes the marker and its transport headers privately. Bypass shared caches, service workers and response reuse on both paths.

## What the candidate does

- The [workspace](../../app/(main)/dearbuild/page.tsx) keeps its administrator check independent of Studio and Location. The action stays inside the workspace access boundary. A Product fragment keeps the current selection and drafts. The user can open a separate plain workspace.
- The [Library page](../../app/(main)/studio/(tenant)/library/page.tsx) retains tenant resolution, Trends, search and source access. Only the exact Estio sources view with zero query keys can qualify. An authorized empty collection qualifies too. A fallback Location still works for Studio. Review requires an explicit matching selection.
- The [server entry](../../app/(main)/_review/document.tsx) checks the page marker and [private hint](review-host-gate.md) before importing the client entry. Only the path and three comparison values cross that boundary. The [launcher](../../app/(main)/_review/launcher.tsx) calls the loaded handshake synchronously from a trusted button click. Delivery says nothing about readiness. A blocked popup or unsupported browser offers no manual link to launch Review.
- The [bootstrap](../../app/(main)/_review/entry.tsx) checks the original Library window and opener before loading the Library host. It completes React Strict Mode effect replay before the live hook claims the document. The [receiver](../../app/(main)/_review/library.tsx) takes the rendered tenant from Studio. It checks the opener and live host again around the handshake import. It attempts reception once and stops waiting after 15 seconds. The [existing handshake](review-handshake.md) owns proof, expiry and cancellation. A lost host or denial clears the session controls. Exit calls End once. Local closure does not confirm server deletion. An unconfirmed session can remain until expiry.
- **3.2d** starts inside the successful Exchange and Check callback. Today only the exit action is available. There is no verified publication, picker, capture, save or write fallback. Bind future publication evidence to the original document, session and tab. Subscribe to abort before loading. Recheck the live host and signal after each wait. Require a fresh successful session check and verified publication before mounting. Discard late completions and reauthorize future writes independently.

## Local checks and limits

**202 tests passed with zero skips** on Node 26.6.0. Strict targeted TypeScript, `git diff --check` and `git diff --cached --check` passed. The isolated script used the staged candidate tree and refreshed source files inside its temporary archive. Both Prisma 6.19.2 generations used private package copies and the guarded path checks.

The [server tests](../../lib/build/review-page-entry.db.test.ts) use the actual Next matcher, middleware, pages, access checks, saved-source query and disposable PostgreSQL 17.10 on a private Unix socket. They simulate Clerk, Next request state and request override application. They stub Trends services, external search and selected view dependencies. Cases include forged input, aliases, RSC, prefetch, disabled settings, missing raw evidence, denial, sign-in redirects, Substo, Design, default Location, empty and populated results.

The [Chrome tests](../../tests/dearbuild-picker/review-page-entry.browser.test.ts) mount the real workspace, Library, Studio provider, [live hook](review-host-signals.md) and handshake in an [offline fixture](../../tests/dearbuild-picker/review-page-entry.test.fixture.tsx). They simulate Clerk, router boundaries, document delivery, tenant reads and Review responses. They use real popups, keyboard activation, focus, history and tab closure. Tests simulate popup refusal, missing Web Locks, redirect timing, expiry and sign-out. They check exit after successful and denied End, denial at each startup step, a copied address, navigation during Check, and ordinary module requests. Desktop and narrow viewports measure 1280 × 844 and 390 × 844. The module checks apply only to the split esbuild fixture.

Run the [guarded private generations](combined-checks.md) once in a single temporary archive with EXIT cleanup. Include `studio/tests/trends-inbox-static.test.ts` in the archive. Use the candidate tree for source files. Run the following in that same private directory after generation.

```zsh
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
echo '{"extends":"./tsconfig.json","include":["middleware.ts","lib/build/access.test.ts","lib/auth/review-*.ts","lib/build/review-*.ts","app/(main)/_review/*.tsx","app/(main)/dearbuild/page.tsx","app/(main)/studio/(tenant)/library/page.tsx","tests/dearbuild-picker/review-page-*.ts*"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-page-entry.db,review-host-gate.db,review-endpoint.db,access}.test.ts \
  lib/auth/{dearbuild-product-routing,host-brand,host-routing-policy,active-location-policy,tenant-context}.test.ts \
  lib/studio/{route-context,access-policy,library-search-policy}.test.ts \
  'app/(main)/studio/_components/'{library-browse.test.tsx,library-auto-enrich.test.ts} \
  studio/tests/trends-inbox-static.test.ts tests/dearbuild-picker/review-{page-entry,host-signals,handshake}.browser.test.ts | tee results.log
grep -q '^# skipped 0$' results.log
```

## Remaining acceptance

- Test real Next HTML, Flight, response headers, client transitions, reloads, history restoration and middleware override handling on both serving ports. Verify private, no-store responses. Check Clerk redirects, session transitions, explicit Location selection and profile revocation with synthetic accounts.
- Inspect built client manifests, scripts, preloads, cache hits and network transfers. Verify ordinary and denied visits receive no hint, bootstrap, live host, handshake or picker. Dynamic imports alone cannot prove production chunk isolation. Inspect logs and telemetry for leaked values.
- Test the original request contract across the complete proxy path. Verify Fetch Metadata, referrer policy, opener isolation, actual redirects, browser focus changes, stale publications and browser restoration. Repeat on physical mobile devices and with assistive technology. No live sign-in, full build, proxy change, activation or deployment occurred.
