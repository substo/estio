# Library behavior checks for owners and coding agents

This candidate can attach one dated import check to the approved decision and feedback in an owner chat. It does not import a video, issue a decision, authorize a check or change the Playbook. No production evidence has been issued.

## Owner comparison

In Product, open **Import video** for one edition. Choose **Compare rule and result** beside the approved decision. The same disclosure appears in a matching unsent preview and in a conversation that used the evidence. It shows duplicate imports, human notes and request retries separately. An unspecified preference cannot create a conflict. The release and test identifiers refer to one dated sample.

Use **Refresh overview** to check the current evidence again. A new read after withdrawal, replacement of the rule or a release switch withholds the old observation. The open view does not monitor the deployment. Historical answers retain the sample that applied to that answer.

The private lookup browser requests the optional projection with `x-dearbuild-library-read: v1` for overview and preview only. Existing clients receive the original shape. New clients can read the original shape from an older server. No endpoint receives signing keys from the browser. The reader requires the exact feature, revision, edition, scope, approved text and both citations. The browser independently checks the pair and rejects ambiguous or malformed envelopes.

The [phone and desktop test](../../app/%28main%29/dearbuild/owner-library-sample.browser.test.ts) uses simulated sign-in, a private PostgreSQL database, temporary signing keys and the real owner handlers. It checks advisory preview, explicit selection, preserved drafts, changed publication, delayed replies and sign-out. The database snapshots match before and after the reads. The [handler tests](../../lib/build/library-check.db.test.ts) include replacement at the same Product revision. No live behavior or operator trust is established.

Candidate `1b7c3173d` passed 175 checks with zero skips. They included the owner comparison, older response shapes, phone and desktop lookup, chat tasks, relay recovery and publication history. Focused TypeScript passed for 198 changed files and their imports. Two older browser tests expected no negotiation header. They now check the exact headers on every request, including the unchanged alias and history reads.

## Evidence contract

- Use two independent Ed25519 signers. The owner maps an approved decision to each criterion. A test operator records a separately authorized measurement. Keep both private keys away from the application. Neither signer can supply the other statement.
- An operator selects the public verification keys in DEARBUILD_CRITERIA_PUBLIC_KEY and DEARBUILD_TEST_PUBLIC_KEY. Each value is canonical base64url of the DER SubjectPublicKeyInfo. Use DEARBUILD_LIBRARY_CHECKS_ENABLED=1 only in a verified environment.
- Write the selected bundle to /home/martin/.deploy-state/dearbuild-checks/estio.json or substo.json. Use an atomic replacement, a private directory and a regular read-only file. Keep the application account unable to modify that directory. Archive prior observations outside this read path.
- Follow the [strict field order](../../lib/build/library-proof.ts) and [executable fixture](../../lib/build/library-check.db.test.ts). Each signature covers its own compact UTF-8 JSON statement. Encode signatures as base64url without padding. Use no extra whitespace or newline. The bundle limit is 8 KiB.
- Bind criteria to the exact approved text digest, subject revision, decision, source feedback, project and edition. Use unspecified when the decision does not specify a rule. Never derive owner approval from observed behavior.
- Record the initial import, a second request for the same URL and a repeat of that request key. Use isolated data and check exact source identities, counts, unchanged human notes and retry rows. Exclude customer content, links, screenshots, secrets and personal information. A check on one edition says nothing about another.
- Require the complete publication identity, including slot and publication time. Check freshness within 24 hours. Select the same feature and one current approved decision with the same feedback. Missing evidence leaves behavior unknown.
- A signed statement identifies its issuer. The issuer must independently check the test and serving environment. A file alone cannot prove execution. The measured result applies at the stated time. Do not equate it with continuous behavior.

A separately enrolled [first coding prompt](first-question-evidence.md) can use the same observation when the owner authorizes that exact version. A read of Product or a conversation in Ask AI does not grant this permission.

## Publication time and evidence

The local candidate compares UTC times at microsecond precision. A release at `12:00:00.123456` cannot use a measurement at `12:00:00.123`. For a clock with millisecond precision, the first usable reading is `12:00:00.124`. A reading at the exact publication time qualifies. A future reading or one older than 24 hours does not.

Use UTC with seconds and up to six fractional digits for signed observations. The snapshot collector still emits three digits. Sign the original statement bytes. Do not edit a signed time. If a reading is too early, take a new measurement on the verified release.

The direct observation tool and signed reader now use the same time limits as the snapshot tool. A rejected measurement leaves the approved decision available. It cannot supply an owner comparison, a difference on Home or evidence for a new prompt.

The same comparison keeps a later rebuild separate from the earlier acceptance in Work. Research cannot claim its daily job against a future publication or a watched source from the future. The source must have been checked within the past 36 hours.

On `79178d22d`, five regression tests reproduced errors with timestamps one microsecond apart. The [operator and signature checks](../../scripts/build/library-proof.test.ts) exercise both sides of publication and expiry. The [owner handler checks](../../lib/build/library-check.db.test.ts) issue a signed report for a later publication of the same commit and build. The [Work test](../../lib/build/release-evidence.test.ts) checks both publication records. The [research test](../../lib/build/watch-research.db.test.ts) checks that early requests consume no work budget.

The final isolated run passed 129 tests in 21 files with zero skips. Focused strict TypeScript also passed. The run included disposable PostgreSQL, offline Chrome, signed samples, rollback, edition separation and first-prompt checks. It did not measure the production importer or authorize any live work.

## Failure and recovery

A difference sends even an autonomous plan to the owner for review. Automatic push stays off. A changed or removed check invalidates a plan that depends on it. Earlier answers keep their dated sample. Remove the active file or withdraw the verification key to stop new use. Test a new issuance after key rotation. Do not replay an old observation after rollback.

The private PostgreSQL rehearsal signs both statements with temporary keys. It tests tampering, expiry, edition isolation, rollback, exact pairing, duplicate submission, owner review and withdrawal. The importer runs against a disposable database. No live Studio or T3 operation runs.

## Prepare and verify an observation offline

The [preparation tool](../../scripts/build/library-proof.ts) reads one JSON object from standard input. It emits compact UTF-8 bytes without a newline. It does not sign, publish, activate the feature or contact a service. Keep the inputs on each signer's separate machine. Never give either private key to the tool or the app.

1. Use the [example inputs](../../scripts/build/library-proof.test.ts) to check the required fields. Confirm the exact approved statement, feature revision, edition and source feedback. Use the criteria command on the owner's machine. The tool replaces the approved text with its digest. Review and sign the exact output separately with the owner key.
2. On the operator's machine, use one authorized isolated test location. Confirm its release independently. Start with one source with saved notes. Capture the original after saving the notes. Repeat the URL with a fresh request key. Retry that request with the same key. Calculate SHA-256 digests consistently across these three observations. Include all source identities, note contents and record versions in the ordered row digest. Use no customer data. A local fixture cannot attest a serving release.
3. Use the observation command. Review the derived source count, original identity check, notes result and retry result. Sign those exact bytes with the independent test key. The output excludes all input row digests.
4. Assemble the two public statements and detached base64url signatures. Supply the expected release and edition independently. Set the two public verification keys. Use the assemble command. It verifies both signatures with the same code as the serving reader. Only install a successful output after separate operational authorization. A rejected request emits no bundle.

```sh
umask 077
node --import tsx scripts/build/library-proof.ts criteria < approved.json > criteria.json
node --import tsx scripts/build/library-proof.ts observation < measured.json > observation.json
node --import tsx scripts/build/library-proof.ts assemble < signed.json > candidate.json
```

The [test](../../scripts/build/library-proof.test.ts) uses temporary keys. It checks valid signatures, an incorrect signer, conflicting editions, repeated fields, inconsistent source rows and changed retries.

## Measure three Studio imports

### Check one release throughout the measurement

Use the [read-only collector](../../scripts/library-observe.py) on the serving host. It checks the release manifest, active slot, publication markers, source fingerprint, Caddy destination and local web build. It checks them before and after the empty Location check and each database read. It never imports, signs, changes routing or obtains a deployment lease.

Use an authorized non-root operator with read access to the release records and Caddy configuration. Use the reviewed scripts from the same checkout. The collector needs the private PostgreSQL service `estio_library_observer` under that account. It connects to the local Estio database as `estio_library_observer` with read-only transactions. Verify that the login can see every reference in the isolated test Location and its membership. A partial view cannot establish that the Location is empty. Do not grant the web runtime access to operator credentials.

Use a private input stream with one compact JSON object per line. Keep standard error separate for stage names. Capture standard output in a new private file. The program emits one series only after all checks pass.

```sh
umask 077
python3 -IBS scripts/library-observe.py > "$private_dir/series.json"
```

1. Supply `edition`, `location`, `actor`, `video_id`, `revision`, `test` and `release`. Use the confirmed feature revision for `revision` and the test Git revision for `test`. Use the five public [publication fields](../../lib/build/release-publication.ts) for `release`. Never pass a lease token or the full manifest.
2. Wait for `original`. Use **Add source** with the exact synthetic video link. Leave the Knowledge destination empty. Save synthetic notes before sending the first observation.
3. Wait for `repeat`. Submit the same URL with a fresh request key. Capture the successful reply before simulating a lost connection to the form. Send the second observation.
4. Wait for `retry`. Retry from the same form without editing the link. Send the observation from this third exchange.
5. Require successful exit. Pass the unchanged result to `node --import tsx scripts/build/library-proof.ts measure` on the test operator's machine. Follow the independent review and signing steps above.

Discard an interrupted series. Use a fresh, empty test Location for a new run. The collector refuses readings outside its 15-minute window. It rejects a replaced publication even if the build ID stays the same. A third request, missing first request or unexpected URL mapping makes the series unusable. Collect all three readings with the same query version.

### Verify each browser request

Use [libraryBrowserStep](../../scripts/build/library-browser.ts) for each observation. Supply the approved edition, Location, video ID and expected build. Use the Playwright request and its own response. Disable redirects and automatic retries. Never send a second POST to obtain evidence. Send one JSON line with the stage and the returned fields through the private input stream.

```ts
const step = await libraryBrowserStep({edition, location, videoId, buildId}, request, response);
operator.stdin.write(JSON.stringify({stage, ...step}) + "\n");
```

The helper checks the destination, origin, tenant, form bytes, response URL, status and build. The collector compares the reported build with the serving publication. It extracts the key from the original form body and requires an identical retry. Earlier key-only input cannot verify this check. Use only a synthetic test URL and an isolated Location without a paired transcription worker. Keep the stream private. The evidence output excludes the request body and identifying fields.

The build header identifies the handling process. It cannot authenticate the operator or prove continuous routing. A missing header invalidates the observation. It does not undo a successful save. Isolate other writers, including background jobs. A changed row alone cannot identify its writer.

### Inspect snapshots separately

The [read-only query](../../scripts/build/library-snapshot.sql) can prepare the digests for steps 2 and 3. Use a separate test Location with no existing references. Use synthetic data only. Keep the snapshots private. Someone could guess short notes from their digest.

Confirm the serving release independently for each request and read. Discard the series if the release changes or the read returns no row. The query checks membership and source records. It cannot verify which server handled the request.

Use the test database service configured in `PGSERVICE`. Use a private working directory for the output and run from the repository root. Set `actor` to the test Clerk ID and `video_id` to the 11-character YouTube ID. Set `original_id` once. Set `returned_id` from each actual response.

1. Import the video and save notes. Capture `original` with the first request key.
2. Import the same URL with a fresh key. Capture `repeat`.
3. Retry the second request with its exact key. Capture `retry`.

In the Studio form, close and reopen **Add source** for step 2. Verify that the request key changed. For a simulated lost reply, keep that dialog open and submit the unchanged entry again. Check that the retry body matches the second request byte for byte. A new dialog can create a new request.

```sh
umask 077
psql -X -qAt -v stage="$stage" -v location="$location" -v edition="$edition" \
  -v actor="$actor" -v video_id="$video_id" -v request_key="$request_key" \
  -v original_id="$original_id" -v returned_id="$returned_id" \
  -f scripts/build/library-snapshot.sql > "$private_dir/$stage.json"
```

Prepare `scope.json` with project, feature, revision, edition, scenario, release and test from the [measurement example](../../scripts/build/library-proof.test.ts). Use the actual publication and test revision. The tool takes the time from the third read. It checks the order, scope, request keys and 24-hour window.

```sh
jq -s '.[0] + {snapshots: .[1:]}' "$private_dir"/{scope,original,repeat,retry}.json \
  | node --import tsx scripts/build/library-proof.ts measure > "$private_dir/observation.json"
```

Review and sign only a successful observation. Continue with step 4. The measurement itself grants no permission to run a task or publish evidence.

### Collector verification on 23 December 2026

The original query accepted a retry observation after another import with a third key. This unrelated import could make DearBuild report a change to the retry. The corrected query requires the first key and its URL mapping to remain on the same record. It checks all keys and mappings across one or two sources. Replacing the first key changes the scope digest. The public signed statement format stays unchanged.

The [Substo browser test](../../app/%28main%29/dearbuild/owner-library-substo.browser.test.ts) drove the collector through the three actual Studio imports in disposable PostgreSQL. The collector agreed with the independent reads. Removing notes changed the result. A third key invalidated the reading. Separate synthetic source records passed until a request mapping went missing.

Eight [operator tests](../../scripts/library-observe.test.py) and 25 combined checks passed with zero skips. They included a changed web build, a replaced manifest, a switch back during the final read and a local HTTP server. The focused strict TypeScript check passed. The existing Prisma `SetNull` and Node `module.register()` warnings remained.

The browser used simulated identity, release routing and external services. The tests used a private PostgreSQL socket. They did not exercise the Linux service login, sign a production observation or measure a live import.

```sh
python3 -IBS scripts/library-observe.test.py
python3 -B scripts/local-heavy-work.py run typecheck python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'owner-library-{difference,substo,sample,links}.browser.test.ts \
  lib/build/{library-import-observation,library-check.db,new-conversation-sample.db}.test.ts \
  scripts/build/library-proof.test.ts
```

### Local verification on 22 December 2026

The [import test](../../lib/build/library-import-observation.test.ts) called the Studio importer against disposable PostgreSQL in two Estio Locations and one Substo Location. All three kept one record and the original notes. A fresh key advanced version 2 to 3. The retry kept version 3. Combining observations from different Locations or editions failed.

The Home and Ask AI tests used measurements from that importer. A separate sample rule requested a second source. Home showed the difference, and Ask AI required review with automatic push off. The test used simulated sign-in, external metadata, summaries, publication and signing authorities. It did not exercise the public Studio HTTP route or validate a live rule.

All 34 checks passed with zero skips across eight suites. Focused strict TypeScript passed on seven inputs and their imports. Prisma retained the existing `SetNull` warning.

### Browser imports and lost replies

The [Studio form fixture](../../app/%28main%29/dearbuild/library-import-form.test.fixture.ts) calls the actual import POST handler with intercepted Chrome requests. The operator reads the second response after commit and disconnects the browser before it receives the reply. The original form retries with the same body. A stale Location and a different origin both fail before import.

The [Estio journey](../../app/%28main%29/dearbuild/owner-library-difference.browser.test.ts) starts with **Add source** at 390 pixels. The operator captures three PostgreSQL snapshots. The signed test result reaches **Home → Needs you** and the Product comparison at 390 and 1440 pixels. Replacing the publication withdraws the comparison. The [Substo journey](../../app/%28main%29/dearbuild/owner-library-substo.browser.test.ts) starts at 1440 pixels. The tool refuses to use that observation for Estio.

Both imports preserved one source and the original notes. Saving notes advanced version 1 to 2. The new import reached version 3. The retry kept version 3. The fixture simulated identity, active Location selection, external metadata, summaries, Mac transcription, signing authorities and the publication. It used the real membership check and storage transactions. It did not contact either website or verify production routing.

The earlier tool could report retained notes when only the retry lost them. The updated tool compares both later reads with the original. A separate fault injection removes notes from a disposable Substo record after the successful retry. The tool reports the loss. A rule about notes alone now detects this difference even without a retry rule. Missing original rows invalidate the measurement. Repeat any affected check before signing. Existing signatures do not change.

The focused run passed 42 checks in ten files with zero skips. Strict TypeScript passed for the eight changed TypeScript inputs and their imports. Prisma retained the existing `SetNull` warning. To repeat the browser and evidence checks on the committed candidate, run the following command on the test Mac.

```sh
python3 -B scripts/local-heavy-work.py run typecheck python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'owner-library-{difference,substo,sample,links}.browser.test.ts \
  lib/build/{library-import-observation,library-check.db,new-conversation-sample.db}.test.ts \
  scripts/build/library-proof.test.ts
```

The focused run also included `lib/studio/library-import-route.test.ts` and `lib/studio/library-import.test.ts`. Run these two separately with `node --import tsx --test` and a matching generated Prisma client.

## Find a difference on Home · 22 December 2026

**Needs you** can show that a dated Library import test differed from an approved rule. Select **Check Estio result** or **Check Substo result**. Product opens the matching feature and edition. It reads the current overview again, even if the same feature was open earlier. Expand **Compare rule and result** to see the individual criteria. A withdrawn or replaced observation can disappear. An absent observation does not establish a match.

The prompt stays in the browser. The shortcut does not submit it. It cannot change a rule, record feedback or start an edit. Return to Home to check for new differences. The dashboard does not monitor the release while idle.

The Home reader uses the same optional header as Product. Other panel views and older callers retain their original responses. The server checks the two signatures, serving publication and exact rule with its feedback citation. It requires the same evidence version after the Product read. It sends at most one shortcut per requested edition. A shortcut contains the feature ID, revision, edition and test date. It contains no feedback, decision text, test payload, signer details or model instructions.

The [Home test](../../app/%28main%29/dearbuild/owner-library-difference.browser.test.ts) runs at 390 and 1440 pixels. It opens a difference by keyboard, returns to Home, changes the publication and opens the same feature again. The previous comparison disappears. The test checks the draft, keyboard focus, revocation and unchanged database records. The [handler test](../../lib/build/library-check.db.test.ts) also checks an agreeing result, a tampered observation, old clients, edition boundaries and replacement of a decision at the same feature revision.

The server needs independently signed evidence and the existing Library checks switch. No live evidence was created. Sign-in, test publications and the two signers were local fixtures.
