# DearBuild 3.4b2d4d · One reported selection in both owner views

**Offline only. Live saves stay off.** The [owner decision](capture-boundary.md) covers the pilot design. A reviewer reports the selection. The server checks access, session, document and release. It cannot verify the pixels that the reviewer saw.

## Journey

1. The [Chrome test](../../tests/dearbuild-capture/reported-selection-journey.browser.test.ts) opens the [opt-in receiver](reported-selection-browser.md) at 1280 × 844. After launch it clicks a random point on **Add source** and enters a multiline Unicode comment and a goal. The editor generates the event ID. The draft sends no Note.
2. The loopback listener drops the reply after the [compiled handler](reported-selection-server.md) stores the Note. **Try again** runs a fresh Check and sends the same bytes and report. Every delivery returns the same event ID and timestamp. **Done** ends Review. The test closes Chrome and checks for one unchanged original, no ticket and no filing.
3. The [owner fixture](../../tests/dearbuild-capture/reported-owner.fixture.ts) opens a fresh process and Chrome profile at 390 × 844. It uses the same disposable PostgreSQL socket and the existing `serving` login. It signs in as the same simulated administrator with a different session. No Review cookie or proof passes to this browser. The fixture scans a synthetic Library page and confirms **Add source** through Product identity.
4. **Saved comments** lists one reference. The owner opens it and selects **Add source** and **Idea** under **Review filing**. The filing table and the feature index remain empty. Only **Confirm filing** sends the change. The owner handler returns revision 1.
5. The owner opens **Product → Add source → Filed comments** for Estio. The view rechecks the index and reads the original and current filing. Both detail responses match the submitted event, exact placement, text, goal, timestamp, selection source and release. Both views show the untrimmed text and **Reviewer-reported** beside the wide Library target. Saved comments shows the release revision and build ID separately. Neither list labels its references.

The database retains one original with every column unchanged and one filing by its author. Queue controls stay unchanged during the owner visit. No consent, guidance review, permit, memory event, routing record, job or conversation appears. Separate [Saved comments](<../../app/(main)/dearbuild/compare-owner-journey.browser.test.ts>) and [Filed comments](<../../app/(main)/dearbuild/filed-comments-owner-journey.browser.test.ts>) journeys check that older stored originals have no source label or explanation.

## Repeat locally

Use a temporary Git index seeded at `e7cef037ccf64bdd3e6e5833c9ab7579a10058e8` on `test/dearbuild-phase-1`. Add only the six changed test and fixture files. Check the staged diff against that base. Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck nice -n 18` for the private runner.

Follow the [archive procedure](../2026-12-19-dearbuild/combined-checks.md) with the [generator guards](guidance-consent-storage.md#local-checks). Include `types`, `tests/dearbuild-capture`, `tests/dearbuild-ingress/delivery`, `tests/dearbuild-picker` and `tests/dearbuild-review-runtime/offline.cjs`. On APFS, use `/bin/cp -cR` for private copies of `prisma` and `@prisma`. Validate and generate only the current private client. Use an empty home, dummy database URLs, blocked fetch and PostgreSQL 17 tools. Set `NODE_OPTIONS` to preload the [network guard](../../tests/dearbuild-review-runtime/offline.cjs) and fetch blocker in both processes. Apply the [library story runner’s Chrome flags](../../tests/dearbuild-review-runtime/run.py) to the archived offline browser test helper only. Keep the application files unchanged.

Run inside the archive with these focused entries.

```zsh
echo '{"extends":"./tsconfig.json","include":["tests/dearbuild-capture/*.ts*","app/(main)/dearbuild/compare-owner-journey.browser.test.ts","app/(main)/dearbuild/filed-comments-owner-journey.browser.test.ts","app/(main)/dearbuild/workspace.tsx","app/api/build/product-memory/route.ts","app/api/build/review-note-association/route.ts","app/api/build/review/route.ts","lib/build/review-launch-http.db.test.ts","middleware.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
node --v8-pool-size=2 --max-old-space-size=3072 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --import tsx --test --test-timeout=125000 --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-capture/*.browser.test.ts lib/build/review-launch-http.db.test.ts \
  'app/(main)/dearbuild/'{compare-owner-journey,filed-comments-owner-journey}.browser.test.ts
```

## Local results and limits

Tree `096eb5f6146c5de09f7ed988d265d8e79e77f58c` passed focused strict TypeScript and Git whitespace checks. **38 tests passed with no failures or skips.** The new journey includes one separate owner process. The parent test requires that process to pass.

- The [exit tests](../../tests/dearbuild-capture/exit.browser.test.ts) verified both release lock orders, including exit after submission and rejection after rollback. The [browser checks](../../tests/dearbuild-capture/reported.browser.test.ts) sent no Note on exit before Save.
- The [retry test](../../tests/dearbuild-capture/retry.browser.test.ts) observed two TLS deliveries for one Save. One explicit retry recovered its receipt. The [HTTP suite](../../lib/build/review-launch-http.db.test.ts) denied both a new Save and receipt recovery after revocation during a wait.
- Node 26.6.0 ran Chrome 159.0.8154.108 with GPU disabled, PostgreSQL 17.10 and TypeScript 5.9.3. Prisma 6.19.2 retained the existing required-field `SetNull` warning. Node reported the `module.register()` deprecation.

The loopback proxy has no upstream. It buffers the Note and supplies a header map. The HTTP suite checks duplicate raw headers separately. The owner browser uses intercepted requests through middleware and the actual handlers. Sign-in, framework context, Location, forwarding and serving evidence are synthetic. These checks exclude live access, shared data, Caddy, a full build and deployment. Live sign-in and release admission still need separate verification.

## Repeat with original browser headers

On commit `8c513fe4`, the combined repeat passed **34 checks with zero failures or skips** and focused strict TypeScript. This run overlaps the 38 checks above. It included the new journey, both older owner journeys, the launch HTTP suite, both release lock orders, explicit Save and observer isolation. It omitted the separate retry suite that constructs synthetic requests. The combined journey still dropped the first reply and required an explicit retry.

Only the temporary test archive changed. The [loopback listener](../../tests/dearbuild-ingress/delivery/loopback.fixture.ts) passed a frozen copy of Node's original `req.rawHeaders` to the [server fixture](../../tests/dearbuild-capture/server.fixture.ts). For each browser Note, the report reader required that array and appended only the simulated forwarded host and protocol. It could not fall back to a normalized header map.

The owner recovered the same original after retry and explicit filing. This verifies the browser's header format at the local TLS listener. It does not verify how a production proxy forwards those headers. The temporary client, archive and database were removed.
