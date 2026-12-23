# A private Library Review session

The [listener process](../../scripts/build/review-session.ts) runs separately from Next and the release operator. It accepts a direct TLS connection for estio.co through a private loopback socket. It starts only when the operator confirms the destination and current admission generation.

The [session supervisor](../../scripts/review-session.py) is a local candidate. Production has no approved first TLS hop or enrolled signer. The existing public Cloudflare and Caddy route cannot supply the original target before normalization. Leave the Review permissions off. The supervisor cannot acquire a lease or open admission.

## Linux supervisor

The existing release operator must hold and refresh the lease throughout the session. It must verify the live revision, web slot and digest of the reviewed bundle independently. Stop if Caddy or another process already holds the address. Do not change the public listener.

The supervisor requires separate installation and authorization. The deployment script does not invoke it.

| Resource | Required state |
| --- | --- |
| `/usr/local/lib/estio/` | Root installs the reviewed `review-session.py`, the existing `deploy-guard.py` and the matching `deploy-review-admission.py`. Keep operator files private. |
| `/usr/local/lib/dearbuild-review/session.cjs` and `/usr/bin/node` | Keep these files and their parent directories under root control. Allow the listener to read the bundle and execute Node. |
| `estio_review_listener` | Give this account a dedicated nonzero group and a disabled login shell. It requires no database or deployment access. |
| `/etc/estio/dearbuild-review/` | Root controls the directory. The listener account owns `chain.pem`, `tls.key` and `signer.der`. Use private regular files without links. |

Use the following argument order from the trusted operator. This command requires two anonymous pipes. A terminal cannot start it directly.

```sh
/usr/bin/python3 -IBS /usr/local/lib/estio/review-session.py "$REVISION" "$WEB_PORT" "$BUNDLE_SHA256"
```

Send one lease token and a newline to standard input. Read the readiness line on a different pipe from standard output. Keep the token out of arguments, environment variables and logs. Supply a clean environment. A missing or malformed response means startup failed.

The supervisor checks the release before starting the child. It binds the socket before it drops privileges. The child starts with no supplementary groups, an empty environment and no operator input. The first challenge must confirm the same slot and generation as the initial observation. Each later challenge checks the lease and route again.

## Listener contract

Use an isolated, unprivileged listener account. Keep the operator, database credentials and release lease in a separate process. Give the listener no access to those resources. Use a clean environment without inherited application settings, proxy variables, debug flags or Node preload options. Disable core dumps and request logging.

Build the standalone entry from a verified checkout with the installed dependencies. Keep the output separate from application files.

```sh
node_modules/.bin/esbuild scripts/build/review-session.ts --bundle --platform=node --format=cjs --outfile=session.cjs
```

The operator must independently verify the route, current web process, credentials and database permissions. Follow the [admission and withdrawal requirements](../2026-12-21-dearbuild/reported-runtime.md#trusted-ingress). An operator supervisor supplies only these descriptors to the listener.

| Descriptor | Input |
| --- | --- |
| 3 | One end of an unnamed Unix stream socket pair. Give the other end to the operator's `watch-route` helper. |
| 4 | IPv4 TCP socket bound to `127.0.0.1:18443` on the same host as the two web slots. Let the listener call `listen`. |
| 5 | PEM certificate chain for the exact DNS name estio.co, leaf first. |
| 6 | Matching PEM private key for TLS. |
| 7 | Separate Ed25519 signing key in PKCS#8 DER format. Enroll the corresponding public key independently on the authorized web slot. |

Supply descriptors 5 through 7 as read-only regular files. Each file must belong to the listener account, permit no group or other access and occupy at most 65,536 bytes. Exclude all other inherited descriptors except standard input, output and error. Close duplicate descriptors in the supervisor after launch. Do not copy secrets into arguments or logs.

Pass the independently verified web port as the only argument after `session.cjs`. Use 3001 for blue or 3002 for green. Wait for the single output line `ready`. Any failure before that line requires a new check. The line confirms local startup only. It cannot prove a browser connection, session authorization or a successful Save.

Use only an independently approved private path that preserves the browser's TLS connection to this listener. Keep the browser origin at https://estio.co on port 443. Preserve certificate verification. Serve only the already signed-in owner. Never install a site-wide proxy, replace Caddy, change public DNS or forward ordinary HTTP from another TLS terminator for this session.

The private listener accepts IPv4 loopback on both ends of the connection. The operator must forward the original TLS stream to port 18443. Never include 18443 in the browser address or Host header. Direct mode still requires port 443. Neither mode accepts proxy headers. A loopback address cannot identify the reviewer.

Stop if another listener owns port 18443. A restart can reuse the address after shutdown while old connections finish closing. The supervisor never enables shared port ownership.

## Restricted database access

The [optional operator script](../../scripts/build/review-access.sql) creates a separate schema and two functions. It creates no login and grants no runtime access. No migration or deployment step runs it. Keep capture off until a separate installation and role review.

- Use the existing non-login admission owner for the schema and both functions. Verify the owner can read and lock each authority row. PostgreSQL requires update privilege for row locks. Do not give that privilege to the Review login.
- Verify both Location foreign keys on `UserLocationRole.locationId` and `_LocationToUser.A`. A platform launch locks the Location against concurrent membership insertion. A team launch locks both membership rows. Both paths lock the administrator, project membership, origin and edition.
- Only `estio_review_app` needs schema usage and direct, non-delegable execution of `review_access.ready()` and `review_access.lock_authority(text,text,text,boolean)`. Keep the web and operator logins separate. Restrict reads to the [tested columns](../../lib/build/review-authority.test.fixture.ts) and check [other session permissions](../2026-12-21-dearbuild/reported-runtime.md#database-and-rollback) independently. The fixture creates disposable roles. Do not use its setup against production.
- The Home check rejects missing execution rights, shared execution and write access to protected tables. It does not certify every production grant. The application repeats authorization and compares the original row versions after taking the locks in the same transaction. A mismatch cancels the write. There is no fallback to broader permissions.
- For rollback, close admission, disable capture and drain sessions before withdrawing function access. Keep the existing comments and receipts. A filtered restore can omit this schema. Verify or reinstall the functions separately before reopening with a new generation.

## Stop the session

Send SIGTERM to the supervisor. It closes the private control socket. The listener also withdraws when the certificate expires or the operator cannot confirm the same release. Stop new connections and let existing Saves finish. A closed browser can still leave one committed comment. Check Saved comments before retrying. Wait for the supervisor to exit before releasing the operator lease. The listener allows up to 70 seconds for shutdown. The supervisor terminates a stuck child after 75 seconds and reports failure. Investigate an abnormal exit before reuse. Never reuse an earlier proof, generation or prepared request.

## Local verification

Run the following checks separately in the task checkout. The browser runner uses the staged Git tree.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --regressions
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --reported-session
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --reported-guidance
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
node --import tsx --test scripts/build/review-wire.test.ts scripts/build/review-forward.test.ts
python3 -B scripts/deploy-review-route.test.py
python3 -IB scripts/review-session.test.py
```

### Private listener and restricted access · 23 December

Commit `d321f7dd5` moved the private socket. The Mac refused the original privileged bind. An immediate restart on the new port initially failed while earlier connections closed. The supervisor now sets `SO_REUSEADDR` before binding and rejects a concurrent listener. The tests use the original listener port checks on both slots.

Commit `dc0e46f7f` added the restricted locks. The initial Home check still offered Review when Begin could no longer lock a membership. Both now reject missing or unsafe execution rights. A change to the project membership while Begin waited for the lock also canceled the launch. The regression runner now includes the release graph helper required by the archive test.

The local tests used staged tree `7cb0d29eb989888f04fd028df0ddad021b159e18`. Focused strict TypeScript passed. The database and release suite passed 159 checks. The browser runs passed 25 dashboard and Library checks, 17 separate process checks and six guidance checks. The guidance journey used a separate confirmation for the rule. Only the Library login could claim an incoming request. Eleven intake and forwarding checks, eight supervisor checks and nine operator route checks passed. There were no skips.

The separate process used platform access on blue and team membership on green. Each saved and reopened one original. An operator disconnect and a closed gate both stopped forwarding. The dashboard journey also covered tab closure after submission, a lost reply, retry and Locate. It detected no new work, filing or delivery.

The fixture used Chrome, production-mode Next.js, temporary keys, an isolated PostgreSQL server and a loopback tunnel. The offline wrapper restricted outbound requests. The operator lease and Clerk session were simulated. The supervisor ran under the current Mac account. The Linux account switch, production keys, private network path, real permissions, live sign-in and live Save remain unverified. Prisma SetNull, protobufjs and Node module registration warnings remain.

### Earlier supervisor checks

Seven supervisor checks and nine route checks passed. The child received only the expected files and sockets. Tests covered a lost lease after the first response, a changed generation before readiness, a port conflict and unsafe files. The anonymous pipe test simulated Linux descriptor names on the Mac.

The supervisor rerun passed all 17 browser checks with zero skips on staged tree `6204704ed0c033421430d3708e50a29bbe1dc54f`. The fixture called the supervisor under the current Mac account. It used temporary credentials and an ephemeral port. Both slots saved and reopened the original. Losing the operator or closing admission retired the listener. The test did not exercise the Linux root entry point, account switch or host file layout. The build retained the Prisma and protobufjs warnings and a Node warning about `module.register()`.

### Earlier listener checks

All 17 [session checks](../../tests/dearbuild-review-runtime/session.fixture.ts) passed on staged tree `4aa22eae6a898b004e6de0f03721e720d0c46f93`. Strict TypeScript passed on the original code. The unmodified process refused an ephemeral loopback port after a valid release observation. The positive tests substituted an ephemeral port in two checks inside a disposable copy. The Mac could not bind port 443 as an ordinary user. The browser requested estio.co on port 443 through a private tunnel.

The [operator fixture](../../tests/dearbuild-review-runtime/session.fixture.py) passed descriptors to a new Node process. It used the real watch loop and disposable PostgreSQL. The lease, route selection and Clerk session were simulated. Only temporary credentials were used. A mismatched slot, an invalid signing key and a certificate file readable by other accounts all prevented startup.

Chrome selected Add source at 390 px on blue and 1360 px on green. Each visit saved and reopened one reviewer-reported comment with its goal. The stored release and build matched the selected slot. Studio records stayed unchanged. No work, discussion, filing, memory or delivery was created.

Each listener closed its port when the operator disconnected with the browser open. A replacement process then retired automatically when the database gate closed. No further browser request was needed. Ten intake and forwarding checks and nine operator checks passed.

This evidence excludes an actual port 443 launch, a live phone, public routing, production certificates, production database grants and a live release switch.

The separate browser regression suite passed all 23 checks on the same staged sources. It covered a submitted Save after tab closure, exact retry, Locate, access loss, replacement of the operator and both web slots. Both browser suites reported zero skips. Prisma retained the existing SetNull warning. The fixture build also reported the existing protobufjs dependency warning.
