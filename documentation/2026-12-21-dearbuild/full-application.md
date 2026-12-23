# DearBuild full application rehearsal

## Astra questions and existing history · 23 December 2026

The [optional model extension](relay-rollout.md#astra-high-for-new-questions) passed 58 focused tests and two compiled listener checks with zero skips. The isolated production build of code tree `ceaedbfbb9c2d046a2f57ede8d02fca3f49fc2fb` generated all 103 pages. The separate strict check covered 197 TypeScript inputs and their imports, including the browser fixture declarations. Next skipped its internal type validation. The existing protobuf, browser data and Prisma SetNull warnings remain.

The [phone test](<../../app/(main)/dearbuild/owner-astra-input.browser.test.ts>) saved an ordinary Sol answer. After both sides enabled Astra, a new unconfigured phone selected Astra for a question. Turning off the web setting before prompt release withheld the next question. Both earlier answers remained readable, and the original Sol row stayed unchanged.

The [compiled relay check](../../tests/dearbuild-built/relay.smoke.ts) verified the model lists before and after the Mac opted in. A later older poll withdrew Astra from ordinary questions. The private checks created no tasks. The separate phone task passed verification on a simulated T3 service. The rehearsal used local PostgreSQL and simulated sign-in. No production setting changed.

## Intake and planning · 23 December 2026

The [model preferences](implementation-progress.md#planning-and-implementation-models) passed 102 focused checks and two compiled listener checks with zero skips. The isolated Next build generated all 103 static pages. A separate strict TypeScript check covered 196 input entries and their imports. The bundled relay passed the Node syntax check.

The staged code tree was `322862f5cd1f0374ce71fe9c0bde43407a6bbbb2`. The rehearsal applied the difference from `65b51f712` to `a2b2652f4` in a temporary copy. The resulting build tree was `9dad4f4f890c771382beb5dca945d7005a032443`. The shortcut remains on its own task branch.

The [phone test](../../tests/dearbuild-built/task.smoke.ts) checked the launch request and the planner prompt separately. T3 received a request for Astra 6.3 high before the planning prompt. The simulated plan specified Astra 6.3 low for the edit and Sol 6.2 high for verification. Three completed turns shared one thread. The compiled listener rejected both missing and changed task access. The test stopped before push.

Chrome used local owner handlers, simulated sign-in, a simulated T3 service and disposable PostgreSQL. The relay called the compiled Next listener on loopback. No live model ran. These tests check the model requests and handoffs. They cannot establish how a live planner will classify a particular change.

Next skipped its own type validation. The separate check covered the selected files only. Existing Prisma SetNull, protobuf and browser data warnings remain. Neither the live deployment nor the installed relay changed.

## Latest release and Full access · 22 December 2026

The [live replacement task](relay-rollout.md#full-access-verification) stopped at **Push task branch**. The checks below used an isolated copy. They did not resume either chat or change the running relay.

The rehearsal combined local candidate `fa6d388a1` with verified task `a2b2652f4`. Neither branch moved during the rehearsal. Reproduce the input with `git merge-tree --write-tree fa6d388a1 a2b2652f4`. The output was `e3f531cbafd7585dc7ee40a2f02065255d757a40`. Temporary copies of the build and combined test runners used that tree instead of HEAD. The shortcut changed three files. The runner removed the build.

The full build generated 103 of 103 static pages. The [compiled listener check](../../tests/dearbuild-built/relay.smoke.ts) passed on loopback with isolated PostgreSQL. The previous preflight response stayed unchanged. The new Mac check matched the build, chat model and six task routes. It required both model checks and delayed receipt support. An unknown claim returned a denial. No preflight or receipt check published a heartbeat or created a turn.

The Mac poller reported Full access for the simulated task model. A subsequent older poll cleared the permission field. Both polls returned no assignment. The database contained zero chat turns, Build jobs and Talk discussions. The test used simulated authentication and a local T3 catalog.

The separate strict TypeScript check passed on all 76 changed TypeScript files since `65b51f712` and their imports. The combined runner passed 138 tests across 44 files with zero skips. It selected changed `.test.ts` files in app, lib and scripts, plus all DearBuild `owner-task-*.browser.test.ts` files. It used the five private Prisma clients. At 390 and 1440 pixels, **Latest release** opened Work and preserved the Home draft. The tests also covered lost model acknowledgements and delayed verification after Mac sleep. These results overlap the earlier task checks. The separate signed Review environment was outside this run.

Next.js skipped its internal type validation. The existing protobuf import and Prisma SetNull warnings remain. These tests do not clear earlier repository-wide diagnostics. The combined source includes the [guidance ingress migration](../../prisma/migrations/20261222130000_dearbuild_guidance_ingress/migration.sql). It grants no permissions. The [web and Mac rollout order](relay-rollout.md#model-check-compatibility--local-candidate) still applies. No migration ran on a shared database.

## Mac task permissions and longer decision histories · 22 December 2026

The rehearsal at `618fb3968` generated all 103 static pages. The compiled listener accepted the planner heartbeat and denied anonymous access to the private workspace. One test passed with zero skips. The script removed the isolated archive. The existing protobuf warning remains. Next.js skipped type validation as configured. The separate scoped TypeScript checks passed. The earlier repository-wide errors remain unresolved.

The staged Mac relay verified the Estio project and six routes in Supervised mode. The [Full access flow](../2026-12-20-dearbuild/ask-ai-t3-mcp.md#full-access-for-new-tasks) still requires a Mac grant. The rehearsal did not activate a relay, create a task or publish the build.

## Result on 21 December 2026

The complete Next.js 15.5.10 application built from the committed application sources at `6d01a22a5`. It generated all 103 static pages. The local build ID was `RI1qM-87vcNmIJm49mjY_`. This build used synthetic configuration. Never reuse it for release.

A temporary copy of the dependencies and a new Prisma client kept the shared checkout unchanged. The Mac build gate serialized the build. The application build skipped type validation as configured in next.config.js. Webpack reported a dynamic import warning in @protobufjs/inquire through Google Cloud KMS. The synthetic environment omitted the viewing-session secrets and Google credentials. No checks relied on those services.

## Separate TypeScript results

After the first build I included all tracked TypeScript sources in scope and the generated Next route types. I ran `NODE_OPTIONS=--max-old-space-size=7680 npm run typecheck -- --incremental false --pretty false` under the Mac gate. The typecheck finished and failed. It reported 238 diagnostics across 66 file paths. Examples include device tunnel, the WhatsApp bridge, SIMRelay type declarations, and route signatures in Conversations and SMS relay.

I compared the 165 changed TypeScript sources at `ac1a2758a` with that copy. All matched byte for byte. No diagnostic pointed to a changed source or its generated route. This comparison does not establish that the earlier branch has identical diagnostics. The separate strict check passed for 164 changed TypeScript files and their imports with a private Prisma client. It excluded instrumentation.ts. That file participated in the full typecheck and the Next build.

## Check the compiled app

Run the [rehearsal](../../scripts/test-dearbuild-built.py) from a Mac checkout with the repository dependencies, Node, Git and PostgreSQL 17 installed. The script tests committed HEAD. Keep the Companion reserve in addition to the measured build space.

```sh
python3 -B scripts/test-dearbuild-built.py
```

The repeat run at `ac1a2758a` used that command from a fresh archive. It rebuilt all 103 static pages. The compiled listener test passed with zero skips. The script removed the second archive after the test.

The [listener test](../../tests/dearbuild-built/relay.smoke.ts) starts the built server with PORT set and no hostname argument. This matches the web slot arguments. The [test preload](../../tests/dearbuild-built/loopback.cjs) binds the actual socket to a random IPv4 loopback port and rejects outbound Node socket connections. PostgreSQL uses a disposable Unix socket. The test uses no external account or existing session. It never follows an HTTP redirect.

- An anonymous owner chat request received a private 403. The dashboard withheld private content. Substo could not open DearBuild.
- The disabled Review route stayed closed. A request without a relay credential, a browser request and a Substo request could not send a heartbeat.
- A task-only heartbeat without planner support failed. No relay record existed after the denials.
- The real Mac polling code checked a synthetic T3 project and model catalog against a temporary Git repository. The built handler accepted one poll. The database recorded Astra high and no ordinary chat models. The handler returned no assignment. The test found zero chat turns, jobs and conversations in BuildTalk.

## Listener limitation

A first test passed an explicit hostname of `127.0.0.1` to Next. Anonymous chat lookup returned HTTP 500. The installed Clerk middleware produced a rewrite to localhost and Next tried to use TLS on the plain HTTP listener. The earlier [guidance investigation](../2026-12-20-dearbuild/guidance-proxy.md) recorded that difference with a simulated rewrite.

The [release script](../../deploy-local-build.sh) passes PORT and leaves the hostname unset. The test passed with those arguments. Keep that distinction when diagnosing the service. No application, proxy, authentication or deployment setting changed to make the test pass.

A signed-in phone task still needs a real owner, the upgraded relay and the canonical release. This check provides no evidence of real T3 permission handling, production identity, public forwarding or external model execution.

## Repeat with the Mac compatibility check

The full build at `ef1a402e8` generated all 103 pages. The [compiled listener test](../../tests/dearbuild-built/relay.smoke.ts) verified that the public version and authenticated preflight matched the actual build file. The request created no relay row. A separate compatible poll established a task-only connection. The test confirmed zero chat turns, Build jobs and Talk records. It rejected anonymous requests and requests with cookies.

The first version of the test used a browser HTML navigation for the version read. The development Clerk middleware returned 307 in the disposable fixture. The repeated test used the Mac fetch default Accept header. It received 200 without following redirects. No middleware or public access policy changed.

The Next build skips type validation. The separate checks and earlier repository-wide limitations still apply. The test used synthetic credentials, no live T3 and a private database. The archive and its build output were removed. See the [operator procedure](relay-rollout.md) for a real deployment.

## Ask-only clarification and review plan · 22 December 2026

At `c5ccb7f6b`, the isolated build generated 103 of 103 pages. The compiled listener passed the private access and task-only heartbeat test. The authenticated preflight verified `supportsAskInput: true` on a migrated PostgreSQL fixture. The separate database test withheld preflight success before the migration. The run did not send a real prompt or change the installed Mac service.

The targeted strict TypeScript check covered 189 changed files and their imports with a private Prisma client. The build covered the instrumentation entry separately. The existing protobuf dependency warning, outdated Browserslist data and Prisma SetNull warning remain. The isolated test has no production secrets. This check does not resolve the earlier repository-wide type diagnostics.

## Task evidence and delegation · 22 December 2026

The isolated build of `acd16c45177dcef8235ae5fdcbeddc3d6973bd7c` generated all 103 static pages. The compiled listener passed one test with no skips. The authenticated preflight returned task evidence version 1 and left the heartbeat table empty. The bundled application then accepted a poll from the Mac code with simulated host and provider support for subagents. A second poll without that support changed the policy and retained the Astra high route. No chat turn, job or BuildTalk conversation appeared.

The listener rejected anonymous chat access. Review remained unavailable. The test used a private database and synthetic configuration. It did not sign in, call a live model, install a relay or change a production record. The test removed the isolated archive.

The build still skips type validation. The dynamic import warning in @protobufjs/inquire and outdated browser data remain. The synthetic build deliberately omitted production credentials. The earlier repository-wide type diagnostics remain outside this check.

The separate strict TypeScript check passed for 211 changed files and their imports. It excluded instrumentation.ts, which participated in the full Next build. Git whitespace checks passed.

## Home differences and long conversations · 22 December 2026

The isolated production-mode build of `c81d8e37d3880d76d93183875a9fc16dc9056f64` generated all 103 static pages. The [listener test](../../tests/dearbuild-built/relay.smoke.ts) passed with zero skips. It requested the optional Library check on Home without signing in. The compiled owner panel returned HTTP 403, a no-store response and only the error field. The relay preflight and both simulated capability settings passed. No task started.

The temporary build used synthetic configuration, a private database and the standard release listener arguments. The runner removed the archive. No account signed in. No public traffic changed. The build skipped type validation as before. The existing protobuf import and Browserslist warnings remain. See [combined verification](implementation-progress.md#current-combined-verification) for the separate type check and signed-in simulations.

## Stop and delivery history · 22 December 2026

The isolated application build at `d1cdf17cc1d4afcd62a706300b06fe8f6579b625` generated all 103 static pages. The compiled listener passed one test with no skips. It checked the public build ID against the authenticated relay preflight. It confirmed task evidence version 2, the planner heartbeat, access denial for anonymous owner requests and the closed Review endpoint. The script removed the build directory.

The build skips type validation. The separate strict check passed for 246 changed files and their imports, excluding root `instrumentation.ts`. The existing protobuf dynamic dependency and outdated browser data warnings remain. Node also warned about `module.register()` in the test runner.

The test used temporary PostgreSQL, local Git and simulated T3. It did not issue a real interrupt, apply a production migration, deploy a build or change the running Mac relay.

## Release tracking and direct intake · 22 December 2026

The clean application sources at `dd1214b7c` built in a private archive. The build generated 103 of 103 static pages. The [compiled listener test](../../tests/dearbuild-built/relay.smoke.ts) passed with zero skips. It verified the private preflight, both relay capability profiles, anonymous denial and disabled Review. No chat turn, job or discussion appeared. The script removed the temporary application after the test.

The test used temporary PostgreSQL and synthetic settings. The listener fixture applies the chat migrations only. The [ingress checks](reported-runtime.md#direct-intake-verification) exercise Review separately. No production service, DNS record, proxy, signing key, database grant or Mac installation changed.

The Next build skips type validation. A separate TypeScript check passed for 253 changed sources and imports with an isolated Prisma client. It excluded the standalone instrumentation entry, which the build compiled. The earlier repository-wide diagnostics remain unresolved. Existing warnings include the dynamic protobuf import, old Browserslist data and Node test loader deprecation. The synthetic environment omitted live viewing-session and provider secrets. Never deploy this test artifact.

## Owner rules and Playbook sources · 22 December 2026

The isolated build of `df35adf30c2d594c945cbb43c3ce64c961b0990d` generated all 103 static pages. The [compiled listener](../../tests/dearbuild-built/relay.smoke.ts) enabled the pilot setup and owner rule settings only in its temporary child process. Anonymous requests for Playbook sources, rule review, rule approval and receipt lookup returned private HTTP 403 responses with no record data. The memory journal stayed empty. The relay preflight and heartbeat passed. No task, conversation or job started.

The runner removed the archive and database. The build skipped type validation as configured. The separate [focused checks](../2026-12-22-dearbuild/product-rules.md) cover the edited application code. The existing protobuf import warning, old Browserslist data and Node loader deprecation remain. This test does not establish a signed-in production result. It produced no deployable artifact.

## Joint rule review and briefing preview · 22 December 2026

The isolated build of `ecc9d1e82` generated all 103 static pages. The temporary listener enabled the [joint rule review](task-questions.md#review-shared-and-edition-rules-together) switch. Anonymous requests for a task read and a plan revision sent the new client header. Both returned HTTP 403 with the generic chat error and a private, no-store response. The database had zero chat turns. The existing private route checks, relay preflight and heartbeat passed.

The [briefing tests](../2026-12-22-dearbuild/product-rules.md#verify-the-briefing-preview) check authorized requests separately. The Next build skipped type validation as configured. The existing protobuf import warning, old Browserslist data and Node loader deprecation remain. The runner removed the temporary archive. No signed-in production session, model, Mac service update or deployment participated.

## Library feature work and reviewed links · 22 December 2026

The complete application at `40a3fa46e` generated all 103 static pages. The compiled listener accepted the planner heartbeat and kept the owner workspace private. One smoke test passed with no skips. The rehearsal used a private database and simulated authentication and T3. It did not use a production credential or submit a task.

The existing protobuf dynamic dependency warning remains. Next.js skipped type validation as configured. The [separate checks](../2026-12-22-dearbuild/library-feature-work.md#local-acceptance--22-december-2026) covered 290 changed TypeScript sources and imports, excluding the root instrumentation entry. This build does not resolve the earlier repository-wide diagnostics. The temporary build archive was removed.

## Ask AI release evidence · 22 December 2026

At `8a6c9d85d`, `python3 -B scripts/test-dearbuild-built.py` built the application from an isolated archive. All 103 static pages generated. The compiled listener passed the private planner check with no skips. It accepted a valid heartbeat, checked the build ID and refused unauthorized requests. The private database contained zero chat turns, Build jobs and Talk discussions after the test.

The test used simulated login and provider responses. It did not contact the live Mac relay or publish the build. Next.js retained the protobuf dynamic import warning and skipped type validation as configured. See the [separate scope and test results](implementation-progress.md#current-combined-verification). The temporary build was removed after the check.

## Updated Product planning · 22 December 2026

At `c579cd607`, `python3 -B scripts/test-dearbuild-built.py` built the full application from a private archive. It generated 103 static pages. One compiled application smoke test passed with no skips. The listener accepted the direct and delegation-capable planner heartbeats. Anonymous owner chat and panel reads returned 403. The private database contained no chat turns, Build jobs or Talk discussions after the test. The runner removed the temporary checkout.

The build reported a dynamic dependency warning from `@protobufjs/inquire` through the Google Cloud KMS dependency. The Next configuration skips type validation. The separate scoped check at `a6ebd0273` passed for 295 changed files plus imports, excluding the root instrumentation entry. Only documentation changed between that check and the build. The earlier repository-wide diagnostics remain separate.

The [product revision journey](task-questions.md#product-revision-checks-on-22-december-2026) exercised the owner UI and handlers separately. The compiled smoke test did not sign in an owner, call a model or submit a task. The public version check still returned `5t44mfCZeNpgAW_yyyG24` during this rehearsal. Run the [release sequence](implementation-progress.md#release-sequence) only under separate authorization.
