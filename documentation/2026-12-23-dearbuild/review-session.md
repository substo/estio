# A private Library Review session

The [listener process](../../scripts/build/review-session.ts) runs separately from Next and the release operator. It accepts a direct TLS connection for estio.co through a private loopback socket. It starts only when the operator confirms the destination and current admission generation.

The [session supervisor](../../scripts/review-session.py) passed a signed closed check on 28 December 2026. The [first session](../2026-12-26-dearbuild/completion-review.md#owner-acceptance-on-28-december-2026) ended without a save. Keep admission closed between authorized sessions. The existing public Cloudflare and Caddy route cannot supply the original target before normalization. Leave the Review permissions off. The supervisor cannot acquire a lease or open admission.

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

## Prepare a closed check without enabling Library tools

Use the canonical release workflow for any change to web configuration. Set `DEARBUILD_REVIEW_CHECK_ONLY=1`, `DEARBUILD_OWNER_LOOKUP_ONLY=1`, `DEARBUILD_REVIEW_ENVIRONMENT=production` and `DEARBUILD_REPORTED_SELECTION_ENABLED=1`. Supply the ingress public key (base64url SPKI) and the dedicated reader password through the existing private release configuration. Keep all private signing material outside the release. Omit the Review, owner reporting and history switches and the launch key. Remove the check-only setting entirely before any separately approved session release. Even a value of zero blocks capture.

This mode checks a signed loopback request to the version handler. It does not install the browser request observer. The reader needs schema usage and direct execution of `review_access.ready()`, `review_access.lock_authority(text,text,text,boolean)` and `review_admission.sample(boolean)`. The readiness function verifies both access grants. The non-login function owner needs no authority table grants for this check. The operator needs only the close operation. Withhold opening, claiming, comment and ticket permissions.

### Installation on 28 December 2026

The Mac uses a pinned host and separate tunnel and approval identities. The SSH service accepts only local forwarding to the private port for the tunnel account. The server keeps a private copy of the exact-host certificate and key in the root-only material directory. Check expiry, the issuer chain and the key match before an authorized session. Caddy renewal does not refresh the copy. The existing copy expires on 20 March 2027.

The admission schema, its tables and functions now belong to `estio_admission_owner`, a dedicated non-login role. The original owner login remains unchanged. The new operator can close admission. It cannot open it. No reader permission permits saving a comment. A restore must recheck ownership, permissions and closure before any use. Never replay a gate or reuse a receipt.

The initial production probe on `7d37c0841` confirmed database closure before and after the check. The web process lacked the signed check configuration and returned no receipt. Require a new successful web probe after releasing the check-only configuration.

## Verify the web process with admission closed

Use the private operator under an independently authorized lease. Keep the entry stop in place. The command needs the same private input and output pipes as a session.

```sh
/usr/bin/python3 -IBS /usr/local/lib/estio/review-session.py "$REVISION" "$WEB_PORT" "$BUNDLE_SHA256" --check-closed
```

The operator checks closure and the serving files before and after the probe. It reserves the private port without accepting connections. The child receives a disconnected socket instead of that port. The child checks the certificate and keys. It then asks the selected Next process to confirm the same publication and a closed gate. Only a successful exit with the exact reply `checked` confirms the local observation.

A closed result means the reader found no valid open generation. A missing gate row or a restored row from another server start also gives this result. The check cannot prove the gate is ready to open.

The command cannot open admission or authorize a browser. Keep the separate release, role, backup, rollback and private TLS checks. Recheck after any change. An operator must still authorize each opening. Do not reuse a receipt as an opening challenge.

## One authorized session after release acceptance

The [opening module](../../scripts/review-opening.py) owns one gate cycle. The deployment script does not call it. The [separate operator](../../scripts/review-operator.py) supplies the approval and database connections. There is no HTTP action, default approval or installed production host. The [browser rehearsal](../../tests/dearbuild-review-runtime/session.fixture.py) supplies local files, a private database and a temporary signer.

Follow the [operator checklist](../2026-12-20-dearbuild/publication-rehearsal.md#operator-checklist-for-a-future-authorized-integration) first. Keep other writers, including sharing, stopped independently. The database gate is shared. A private browser listener alone cannot isolate every writer.

A trusted host must supply all of the following inputs to `run`.

- Use the installed guard and an independent lease for the accepted publication. Refresh that lease until final closure. Do not reuse the publication token. The module takes the exclusive operation lock. Keep deployment and other operators out for the full session.
- Use the trusted supervisor, its protected files and a reserved socket. Follow the [Linux installation requirements](#linux-supervisor). Keep the external entry stop in place until the listener confirms readiness.
- Use the [signed approval](#signed-operator-approval) for one session. Match the complete `request` string, including the publication time, slot, revision, build ID, source fingerprint and listener bundle digest. Check identity, expiry and lease ownership independently. Atomically consume the decision before returning `True`. The string identifies the request. Possession of that string grants no permission.
- Use the separate reader and operator logins. Supply the verified query function and a direct `transactions` connection to the same database. Pin the destination independently. Use a private service file and a clean environment. Never pass a password in arguments. Do not use a connection pool.
- Bind `on_start` to withdrawal on operator shutdown. Keep the listener's readiness pipe private. A missing reply or an abnormal exit requires reconciliation.

The first signed check verifies the closed web process before approval. The operator then compares the database name, OID, port, address and server start time with the reader. A committed close sets a new challenge inside one PostgreSQL session. The challenge stays in that backend. A second signed check verifies closure again. Only then can a separate transaction use the challenge to open the exact publication.

The reader checks the committed generation independently. The listener rechecks that generation before accepting a browser. On withdrawal, the listener drains submitted Saves. The operator checks lease ownership, publication and generation before closing. A separate reader must confirm closure before success.

On a lost reply, keep external entry stopped. An open may have committed. Never retry the operation to discover its result. Check ownership and reconcile the gate with a fresh reader. If ownership or the generation changed, the old operator cannot safely close the replacement. Obtain a fresh authorized close under the correct lease before reuse.

## Signed operator approval

The [approval verifier](../../scripts/review-approval.py) accepts one signed decision for one opening. This decision covers the private route only. Each person still needs current membership and a verified Library session. The operator cannot approve a Product rule by opening the route.

### Installation boundary

Keep this operation separate from deployment. The [27 December installation check](../2026-12-26-dearbuild/completion-review.md#inactive-library-installation--27-december-2026) covers the inactive files only. See the [closed installation](#installation-on-28-december-2026) for the later enrollment.

#### First installation with access disabled

The [installer](../../scripts/install-review.py) installs six files only. It leaves the existing deployment guard, accounts, databases, Caddy and web configuration unchanged. It cannot start a listener or create credentials. Keep all Library permissions off.

1. Use a clean, reviewed checkout. Run `python3 -IBS scripts/install-review.py --pack` and direct standard output to a private file outside the repository. Verify the source revision, package digest and listener digest printed on standard error. Keep that exact package for the approved installation.
2. Verify the installed guard and accepted publication independently. Use a fresh release guard lease for the accepted web revision. Keep it active through the entire operation. Under the monitored operation, run the reviewed installer with `/usr/bin/python3 -IBS` and the arguments `--preview PACKAGE_SHA256 LIVE_REVISION LIVE_BUILD_ID`. Supply the lease token, a newline and the exact package through private standard input. Never log the input. Verify the code and package independently before supplying either to the privileged process.
3. Check the preview against the approved source and build. Require an unprovisioned admission schema and no enrollment directories. Obtain explicit authorization before replacing `--preview` with `--install`. Run preview again after installation. An empty file list confirms identical installed contents and modes. It does not confirm access.
4. After interruption, keep access off. Inspect the files and repeat preview with the original package under a fresh lease. The installer skips identical files and refuses conflicts. It writes the operator entry point last. Never remove signing material or a journal to make this check pass.

#### Independent enrollment

- Install the reviewed `review-operator.py`, `review-opening.py` and `review-approval.py` under the same root controls as the [Linux supervisor](#linux-supervisor). Verify the absolute paths for Node, PostgreSQL and OpenSSH. Check that the independent release guard and the Caddy configuration describe the serving process.
- Keep `/var/lib/estio/review-approvals` root-owned with mode `0700` on a durable local volume. Use a private `allowed-signers` file with mode `0600`. Store one line containing `estio-review-operator ssh-ed25519 PUBLIC_KEY` and a final newline. Replace `PUBLIC_KEY` with the independently verified OpenSSH public key field. Omit comments and options.
- Keep the dedicated operator signing key outside the web server, listener and deployment credentials. The key must differ from the ingress key. Verify its owner and the accepted release before enrollment. Key replacement invalidates pending checks. Stop entry and withdraw any active session separately.
- Keep the journal across restarts. Each private receipt records the exact request, signer, signature and consumption time. The verifier creates each file exclusively and flushes the file and directory before a gate write. Keep incomplete receipts. Do not recover a session by restoring an earlier journal or deleting a receipt.

### Operator with a separate release lease

The [operator](../../scripts/review-operator.py) can acquire its own lease after release acceptance. This option uses the installed deployment guard. It never uses the publication token. It holds the deployment lock through signature review, browser use, withdrawal and the final admission check. A competing deployment or a changed release stops startup.

Use the [operator checklist](../2026-12-20-dearbuild/publication-rehearsal.md#operator-checklist-for-a-future-authorized-integration) first. Require explicit permission for each operation. Keep the external entry stop in place. Supply separate anonymous pipes for standard input and output. Run each command from the trusted private host with a clean environment. Never log the pipes.

1. Check the current web process with entry closed. Require the exact line `checked` and exit status zero. This check cannot approve a session.

   ```sh
   /usr/bin/python3 -IBS /usr/local/lib/estio/review-operator.py "$REVISION" "$WEB_PORT" "$BUNDLE_SHA256" --check-closed
   ```

2. Obtain separate authorization to start one session. Match the accepted release and reviewed bundle again.

   ```sh
   /usr/bin/python3 -IBS /usr/local/lib/estio/review-operator.py "$REVISION" "$WEB_PORT" "$BUNDLE_SHA256" --private-session
   ```

3. Expect the challenge first. The server generates the lease token internally. Verify and sign the challenge as described below. Keep the input pipe open after sending the signature. Wait for `ready` before allowing private access.
4. Stop external entry. Close the input pipe to withdraw the session. Any additional input also requests withdrawal. Wait for `closed` and exit status zero. If either is missing, keep access stopped and reconcile the gate independently. A disconnect can leave a submitted Save in progress. Check **Saved comments** before submitting again.

The server checks the input pipe after signature verification and before each startup write. It monitors the pipe during the session. The session can close safely only while the same operator still owns the same release and admission generation.

### Host protocol with an existing independent lease

Use the trusted host only after the [release checks](#one-authorized-session-after-release-acceptance) and explicit authorization. This command requires separate anonymous input and output pipes. Never invoke it from the web application.

```sh
/usr/bin/python3 -IBS /usr/local/lib/estio/review-operator.py "$REVISION" "$WEB_PORT" "$BUNDLE_SHA256"
```

1. Supply the independent lease token and one newline through the input pipe. Keep the lease heartbeat active until shutdown. Do not log either pipe.
2. Read the one-line JSON challenge. Check the host, namespace, time limit, nonce, action, publication and bundle digest against independent evidence. Stop on any mismatch. The lease token stays on the server.
3. For an approved session, sign the exact ASCII line including its final newline. Use OpenSSH signed messages with namespace `estio-private-library-opening-v1`. Send the complete armored signature as a single standard base64 line. Close the input pipe to decline without signing. A new process generates a different challenge.
4. Require the exact line `ready` before allowing the private connection. Failure consumes any recorded approval. A signature can authorize a start for at most 120 seconds. Both the wall clock and the monotonic clock must pass. The operator rechecks the original lease owner, key and time before each startup write.
5. On shutdown, withdraw external entry and send the operator SIGTERM. Require `closed` and exit status zero. The approval deadline does not cut off submitted Saves or prevent withdrawal. A missing acknowledgment requires independent reconciliation before the next attempt.

## Private Mac window

The [Mac launcher](../../scripts/review-browser.py) is a local candidate for an authorized owner. It does not install a listener, open admission, enroll a key or change the public web route. Production setup remains pending.

1. Use a standard Mac account with Google Chrome. Use a direct network connection. Do not change managed proxy settings. Keep the dedicated profile separate from your usual Chrome profile.
2. Run `/usr/bin/python3 -IBS scripts/review-browser.py --sign-in` from the reviewed checkout. This opens the public DearBuild page with a dedicated profile under `~/.estio-library/Chrome`. Sign in there. Quit that Chrome instance fully before the private session. A profile lock blocks reuse.
3. Require an independently approved SSH account for this device. Restrict `estio_review_tunnel` to local TCP forwarding to `127.0.0.1:18443` only. Disable shell sessions, commands, remote forwarding, agent forwarding, stream sockets, X11 and TTY allocation. Keep all operator, signing and database permissions separate.
4. Verify the destination address and host key independently. The Mac requires a dedicated `~/.estio-library/id_ed25519` identity for batch authentication and a single pinned line in `~/.estio-library/known_hosts`. Use the alias `estio-library`, key type `ssh-ed25519`, the verified key and a final newline. Require owner-only directories and regular, private files with one link each. Do not reuse deployment keys.
5. Wait for the operator to confirm readiness. Run `/usr/bin/python3 -IBS scripts/review-browser.py --review`. The process checks a trusted TLS certificate for estio.co. Chrome checks TLS independently. Stop on any certificate error, missing session or unexpected destination.
6. Quit the dedicated instance when finished. Require the operator to withdraw the session and verify closure independently. Check Saved comments after an uncertain Save. Closing a window can leave an accepted comment.

The private window maps only `estio.co:443` to the temporary local forward. HTTPS keeps the original host and port. Other applications retain their normal network settings. The launcher checks one persistent TLS connection. The private listener answers a cookie-free HEAD check without issuing an admission proof or contacting Next. Withdrawal closes the connection. The launcher ends its browser and forward without reconnecting. This check proves route availability only. The web application still verifies the owner, Location, session and release.

### Local Mac route checks · 23 December

The [OpenSSH fixture](../../tests/dearbuild-review-runtime/browser-route.fixture.py) used temporary SSH keys, a local certificate and a loopback server. OpenSSH checked a disposable public key in a temporary directory under the Mac user's home. The fixture removed the directory after each run. It did not use the owner's SSH settings.

The [Chrome journey](../../tests/dearbuild-review-runtime/session.fixture.ts) exercised blue at 390 px and green at 1360 px. Both rejected a wrong host key. Both accepted an authorized tunnel. The browser kept the original DearBuild and Library URLs. A browser HEAD request with cookies received 400. Each session saved one additional reviewer-reported comment on the correct release. The operator closed admission and the tunnel. A new navigation failed. Reusing the earlier approval left the database unchanged.

The browser used a temporary Playwright profile and a pin for the test certificate. Only the fixture used these overrides. The visible profile, production certificate, real sign-in, SSH account, lease and production listener remain unverified.

All 100 focused checks passed with zero skips. The session runner also passed strict targeted TypeScript. The existing Prisma SetNull warning and protobufjs build warning remain.

| Command | Passed |
| --- | ---: |
| `python3 -B tests/dearbuild-review-runtime/run.py --reported-session` | 35 |
| `/usr/bin/python3 -IBS scripts/review-browser.test.py` | 9 |
| `python3 -IB scripts/review-session.test.py` | 10 |
| `python3 -IB scripts/deploy-review-route.test.py` | 9 |
| `python3 -IBS scripts/review-approval.test.py` | 12 |
| `python3 -IB scripts/review-opening.test.py` | 13 |
| `node --import tsx --test scripts/build/review-wire.test.ts scripts/build/review-forward.test.ts` | 12 |

## Private web check

The [supervisor](../../scripts/build/review-supervisor.ts) checks the selected web process before the first private connection and on each renewal. The normal session requires the same open generation. The closed check uses a separate signed message. Neither check can substitute for the other.

The [probe](../../scripts/build/review-check.ts) sends a random challenge and timestamp signed for one local port. It sends no expected publication, database generation, user identity or cookie. The [web process](../../lib/build/review-check.ts) accepts only the exact loopback GET for `/api/version`. It verifies the signer loaded by the Review handler, the current slot, the original build and the private login. It compares current files and the database sample. It uses no browser admission proof.

The normal response body retains its build ID and timestamp. Only a valid check receives the additional response header. The listener compares the receipt with the exact publication and admission state. It refuses redirects, cookies, stale or oversized replies and a different build. An unsuccessful renewal withdraws the route. Ordinary health checks remain available. No owner action or database write runs as part of this check.

The check assumes that the operator controls the loopback destination. It cannot attest to a compromised host, verify a public proxy or prove what a person saw. A separate owner authorization and the existing in-transaction checks remain necessary for each Save.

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

Pass the independently verified web port as the only argument after `session.cjs`. Use 3001 for blue or 3002 for green. Wait for the single output line `ready`. Any failure before that line requires a new check. The line confirms the local listener and a successful web check. It cannot prove a browser connection, session authorization or a successful Save.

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
python3 -IB scripts/review-opening.test.py
python3 -IBS scripts/review-approval.test.py
```

### Signed approval and restart · 23 December

Commit `ec71536fc` matches tree `ff3bf6f0c8ca3a676ab4f39c948405c5dec77383`. All 79 checks passed with zero skips. They included 12 approval tests, 13 opening tests, 10 supervisor tests, nine route tests and 35 session checks. The first focused TypeScript check rejected a missing test environment setting on the temporary signer. The corrected fixture passed strict TypeScript.

The [approval tests](../../scripts/review-approval.test.py) held the nonce and clock constant to offer identical signed bytes to two processes. One recorded the approval. A third process after restart also refused reuse. The tests covered a changed scope, signer, namespace or lease owner, expiry, a clock rollback, private file permissions and a failed disk flush.

The [browser test](../../tests/dearbuild-review-runtime/session.fixture.ts) used a temporary OpenSSH key and the same approval verifier and operator session as the host. A declined request created no receipt. A database identity mismatch consumed a valid signature but left the gate unchanged. Each local web slot then accepted a new signature, saved a comment and confirmed withdrawal. A fresh operator process received the earlier signature for its new challenge. Both slots rejected it without a new receipt, gate mutation or additional comment.

The fixture selected the signing key automatically in the isolated test. Production requires independent human authorization. No production key, service, grant or route changed. The Linux installation, root checks, privilege change, independent live signature, private TLS path and signed-in owner acceptance remain unverified. The full application build below predates this operator-only change. The session checks used production-mode Next fixtures and disposable PostgreSQL. Existing Prisma, protobufjs and Node warnings remain.

### One opening and withdrawal · 23 December

Commit `97e11bf9f` matches tree `a0ce5feff44439b6c15587f9670e874362330e5e`. The session runner passed 33 checks. Focused strict TypeScript passed. Twelve opening tests, ten supervisor tests and nine route tests also passed. All 64 checks ran without skips.

The browser test kept the earlier session and its original note. It then tested an independent opening on blue at phone width and green at desktop width. Both operators rejected an existing opening and a denied request. A simulated database identity mismatch left the gate row unchanged. Each authorized session received a new generation. Chrome saved one additional reviewer-reported selection. Withdrawal stopped the socket and closed the gate. The reader confirmed closure. The original release, build and placement matched the new note. No work started.

The fault tests covered competing operations, permission reuse, a changed route, failure after close, lost replies, a failed listener, replacement and lease expiry. They used actual local release files and locks with simulated database responses. The two-slot test used disposable PostgreSQL, separate logins, a private TLS tunnel, the release guard and the running Next process. Approval, Clerk, Caddy configuration and the guard's process identity were fixtures. No production authorization, role, key, listener or operator host changed.

The [full application rehearsal](../../scripts/test-dearbuild-built.py) at `5dd14ac71` generated all 103 static pages. Both compiled checks passed with zero skips. They exercised the relay heartbeat, anonymous denials and a phone task through verification with isolated services. A malformed check sent through the public route returned the ordinary build ID and timestamp with caching disabled. No public response in these tests contained the private receipt header. The compiled server graph matched the agent command. The graph digest did not appear in static JavaScript.

The rehearsal removed its temporary archive. Next skipped its internal type validation. The separate strict check covered the session fixture and imports. Existing Prisma, browser data, protobufjs and Node warnings remain. The isolated build omitted production secrets and reported missing viewing-session settings.

### Web process verification · 23 December

On test tree `be26ca7318155d14681b42640346b61d79a97579`, both slots reported readiness with a valid signing key that the web process did not recognize. The defect concerned listener startup. The test did not establish an unauthorized Save.

Commit `b5321c262` added the signed web check. Tree `d9a6ce11c13292d6911cfde2b09b4dc5e50ec4d3` passed 215 application checks. The listener refused the unregistered signer, a different generation and a different publication timestamp. Removing the permission to lock access records stopped an idle session on renewal. Ordinary version responses kept their original body. The check consumed no browser request proof.

The [closed check](#verify-the-web-process-with-admission-closed) refused an open gate on both slots. With admission closed, only the enrolled key obtained a receipt. The gate row version stayed unchanged. A browser connection to the reserved port failed. The operator tests also rejected a release change or an opening during the check.

Commit `d853754a8` matches test tree `01fdcf4f97195c1a4107199fbd4a5ba5ab84338b`. A temporary wrapper reused the source archive, private Prisma client and focused strict TypeScript check across the four application suites. It ran the same cases in sequence. All 250 checks passed with zero skips.

| Check | Passed |
| --- | ---: |
| Separate session process | 29 |
| Dashboard and Library | 25 |
| Guidance | 6 |
| Database and release regressions | 159 |
| Intake and forwarding | 12 |
| Supervisor | 10 |
| Operator route | 9 |

The tests used local Chrome, production-mode Next fixtures and disposable PostgreSQL. They simulated sign-in and lease ownership. macOS refused the socket option that checks listener state on Linux. The Mac fixture checked connection refusal directly. Linux still requires the socket option. Prisma, protobufjs and Node warnings remain.

These tests did not exercise the Linux account switch, production signer enrollment, public proxy, real owner sign-in or a live Save. The production listener remains off.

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
