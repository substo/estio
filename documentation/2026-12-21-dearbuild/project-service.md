# Independent project service

The [console](../../scripts/build/projects/desktop.ts) runs in its own local Chrome window. The [service](../../scripts/build/projects/service.ts) has five modes. It never uses the Estio operator endpoint. A browser cannot select a database, checkout path or user. A connector cannot request administration or execute code.

## Isolation and access

1. Use a separate PostgreSQL 17 installation. Create a new empty database named dearbuild_projects. Use a trusted operator role that owns the database. Keep Estio data and logins out of this installation.
2. Provision dearbuild_console and dearbuild_connector as separate LOGIN NOINHERIT roles without memberships or elevated privileges. Use private Unix sockets with peer authentication for the respective service accounts. Do not give these database logins to end users or models. Each service is trusted across its projects. The application enforces project access.
3. Run psql with -X -v ON_ERROR_STOP=1 and [isolated.sql](../../scripts/build/projects/isolated.sql) as the operator. Supply the dedicated database and socket explicitly. Do not add this script to Estio migrations. The bootstrap rejects a different database, privileged logins or existing application relations. This check cannot prove the physical host is separate.
4. Maintain build_directory.account with stable internal IDs and labels. For each owner, add the approved GitHub repository, canonical checkout, exact commit and optional HTTPS origin to build_directory.source. Use build_directory.reviewer for eligible invitations. A directory entry grants no project membership. Use trusted local checkouts. Registration reads committed page names without fetching or executing the application.
5. The trusted host verifies the user before issuing a short-lived session. Generate 32 random bytes. Write their lowercase hexadecimal form to a new private file with mode 0600. Insert only the SHA-256 digest of the 64 ASCII characters into build_directory.login with the account ID and expiry. Never put this value in logs, command arguments, a URL or the browser. Deleting the login ends the session. Setting the account inactive also revokes memberships. Re-enabling the account does not restore them.

Set DEARBUILD_PROJECT_SOCKET to the absolute socket directory. DEARBUILD_PROJECT_PORT defaults to 5432. Run the required mode from the candidate root with its dependencies and generated client. These commands start separate processes.

```sh
node --import tsx scripts/build/projects/service.ts console
node --import tsx scripts/build/projects/service.ts http
node --import tsx scripts/build/projects/service.ts mcp
node --import tsx scripts/build/projects/service.ts sweep
```

- **console** requires DEARBUILD_PROJECT_LOGIN_FILE with the absolute private file path. Chrome receives local HTML, JavaScript and CSS. The process checks access on every command and locks the directory through each registration or management write. The [idle window checks](#idle-window-checks) run every 15 seconds. The host must also clear the file on sign-out.
- **http** listens on IPv4 loopback only. DEARBUILD_CONNECTOR_PORT selects the port. The default assigns a free port. Send signed JSON to the printed endpoint. Web origins, cookies, authorization headers and messages above 8192 bytes are refused.
- **mcp** serves dearbuild_project_v1 over standard input and output. A harness must sign the same versioned requests as HTTP. A signature identifies the enrolled device. It cannot certify code behavior.
- **sweep** redacts expired event payloads, including on paused projects. Schedule it separately under the console service account. It preserves receipt IDs and digests. Nothing installs a system schedule.

Use the [owner checklist](project-rehearsal.md#owner-checklist) for preview, confirmation, device pairing, policy, evidence and disconnect. The first registration is paused. Real device enrollment, directory custody and operator approval remain external.

## Review devices before activation

The console shows the devices and permissions covered by **Review limits**. Every policy that enables connections must supply `reviewedDevices` in the same ID order as the console. Use an empty array when there are no devices. A pause can always omit the list. The service checks the IDs under the same project lock as pairing, rotation and revocation. A replacement has a new ID. A mismatch cancels the transaction. The console shows the latest list for a new review.

The [two-window test](../../scripts/build/projects/desktop.browser.test.ts) reproduced a stale activation on 27 December. The owner started the review at 390 px and added a device at 1280 px. After the fix, the original approval left the project paused. The next review showed the new permission. Activation and disconnect then succeeded. Database checks rejected an omitted list, a replaced ID and a revoked ID. All 34 independent project checks and focused strict TypeScript passed. Chrome and the offline Codex client used temporary projects, isolated accounts and simulated model responses. No real device was enrolled.

## Idle window checks

The local console checks the signed-in account and session before and after each request. It also checks the last displayed result every 15 seconds. A failed check closes that window and cancels its pending question. A response that has already reached the model may still finish. Reopen the console with current access. Check the original receipt before asking again.

- **All projects** checks each displayed membership version and repository name. Removing and restoring a membership changes its version. A new invitation alone leaves the current form open.
- **Preview pages** checks the selected repository, local checkout, revision and origin. An operator change to that selection invalidates the preview.
- **Project details and exports** check the selected membership. Owner views also check the source record for the project and the reviewer directory.

The access check runs in the local process. The page receives no membership version, checkout path or login credential. A withdrawal can remain visible until the next successful contact with the directory or a failed check. The window cannot retract a previous copy or export.

The [idle window tests](../../scripts/build/projects/desktop.browser.test.ts) reproduced three stale displays on `de7eb1be2`. They call the same check as the timer. Chrome then verified membership renewal, source removal in both views and draft retention after a new repository appeared. The 10-file run passed all 24 checks with zero skips, including the offline Codex acceptance test. Focused strict TypeScript passed. Tests used a disposable database, synthetic accounts and a local model simulator. They did not enroll a live repository.

## Recovery

Stop clients and block both service logins before restore. Use a complete private dump with --exclude-table-data=build_directory.login. Restore into an isolated empty database using the original object owners and grants. Keep network and device access closed.

Run [recover.sql](../../scripts/build/projects/recover.sql) **only on the restored copy**. This invalidates current sessions, directory assignments, memberships, devices and policy generations. The script preserves project maps, features, receipts and audit history. Compare the restored evidence with the last trusted directory, project memberships and external receipts. Grant only verified current access. Reissue sessions and re-pair devices. Resume one project only after its owner checks limits and history.

## Verification

```zsh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 scripts/build/projects/{connector.db,console.browser}.test.ts
```

Both tests passed with zero skips. The fixture uses two databases on one disposable socket-only PostgreSQL instance. The pilot constraint remained intact. The tests used real restricted roles, a loopback HTTP listener, a separate MCP process and headless Chrome. They verified rejection of unauthorized initialization, repeat initialization and recovery with connected clients. These expected refusals print PostgreSQL errors. A restored active device became unusable. A new approved session reopened only the original owner's renamed feature. The second project stayed private. The scoped TypeScript check passed. The visible desktop window, live account provider, a physical second device and a separate production cluster remain unverified.

## Connect a coding tool

Use the [local device client](../../scripts/build/projects/device.ts) when a tool cannot sign a request itself. Run the device under a dedicated local identity. Isolate that identity and its files from project commands and other devices. A process with unrestricted access to the same account could read the key. An MCP tool call receives neither the key nor a database connection. The project connector and device must run on the same host.

1. Choose a trusted installation outside every managed repository. Run all commands from that installation. Use a protected directory tree for the service and device files.
2. Create a connector-owned directory with mode 0750. Give its group only to authorized devices. Set DEARBUILD_DEVICE_SOCKET to the absolute resolved path ending in /connector.sock. The complete path must fit in 98 ASCII characters. Use the private database socket settings above. Run the connector as the restricted service account.

```sh
node --import tsx scripts/build/projects/service.ts socket
```

3. Create an empty 0700 directory under the device account. Set DEARBUILD_DEVICE_DIR to its absolute resolved path. Run this command once. It creates device.pem with mode 0600. It refuses to overwrite a key.

```sh
node --import tsx scripts/build/projects/device.ts init
```

4. Copy only the printed public key. In the console select the project, harness and required permissions. Review the device and confirm. Check the limits before activating connections. Open **Device setup**. Compare the public key. Save the displayed profile as profile.json in the device directory with mode 0600.
5. Give the trusted launcher DEARBUILD_DEVICE_DIR, DEARBUILD_DEVICE_SOCKET and DEARBUILD_CONNECTOR_UID. Use the connector account's numeric user ID. Never give it a database login. Configure the harness to run the following command over private standard input and output.

```sh
node --import tsx scripts/build/projects/device.ts mcp
```

The client offers only the operations in the profile. The server independently checks every operation. The first call negotiates permissions. A new process or a session older than 14 minutes negotiates again. Each negotiation consumes one budget entry. The client never resends an operation automatically.

Give each event a UUID. Keep its exact input for receipt recovery. For feedback and evidence, supply the event ID from register-work as work. Use a fresh read event after a map change. After a policy change, replace the profile and restart the device. For rotation, create a new directory and key first. Replace the old device in the console. Stop the old process and retire its key under the host's credential policy.

The [device test](../../scripts/build/projects/device.db.test.ts) used two local MCP clients and a private PostgreSQL database. It covered separate repositories with the same work ID, both harness labels, concurrent retries, restart, altered requests, narrower tools, invalid files, pause and revocation. The console test checked the actual profile at phone width. These tests use synthetic owners and one local operating system account. They cannot establish real T3 or external agent enrollment, cross-account isolation or a live operator's trust configuration.

## Carry a decision into another conversation

Select a confirmed feature. Enter one project rule, a reason and a source reference. Review the exact text. Confirm it separately. The source is an owner citation. It does not prove a test passed. Only the owner can approve a replacement or withdrawal. The console keeps the latest 50 records in view and includes the full history in the private export. Event expiry does not remove decisions.

Enable read-guidance separately for each approved device. Existing read-context permissions disclose no rule text. The tool needs the exact feature ID and current feature version. A fresh event should precede an edit. A current answer includes the rule, reason, source and decision number. A feature edit withholds the rule until the owner reviews it again. A withdrawal keeps the history and returns no active rule. A stale selection or changed receipt fails. The application cannot force an outside coding tool to call the reader.

New installations include [the decision schema](../../scripts/build/projects/decisions.sql). For an earlier **independent** installation, stop clients, confirm a recoverable backup, then apply that file once using psql -X -1 -v ON_ERROR_STOP=1 as the operator. Keep it outside Estio migrations. A rollback must retain the rule history. Stop older writers that cannot evaluate it.

Three integration tests passed without skips. The console covered approval, withdrawal, mobile controls and read-only review. The device test covered competing approvals, corrected features, notification of missing review, fresh rules and changed receipts. The restore test recovered both versions of a corrected decision. Two client labels used the same fixture driver. Neither a real external model nor the live T3 client ran.

```sh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 scripts/build/projects/*.test.ts
```

### Check a decision after a feature changes

Open the feature in the independent project console. Read the decision number, feature revision and local date. If the feature changed, **At decision time** gives its original name, purpose and page. **No page** means that the feature had no page link at that revision. Earlier page names are historical text. Opening a feature link still resolves the current record.

Open **Earlier decisions** to see a replaced or withdrawn rule. A rename can leave the latest rule marked **Needs review after a feature change**. Only an owner can approve a replacement. Connected agents still receive only the current guidance for the requested revision. A stale rule stays unavailable.

Owners can select **View private export**. In the export, match each decision in `history` to `featureHistory` using both the feature ID and version. For example, a decision with `feature` equal to the ID of Upload and `version` 1 belongs to the revision with that `id` and `version` 1. The `features` list contains only the latest revision of each feature. The `recorded` dates use UTC. Older exports may lack `featureHistory`. Never infer the earlier name from the current revision.

This read uses existing feature records. No schema update or additional device permission is necessary. A reviewer can read decisions but cannot open the private export.

### Independent Codex client check · 22 December 2026

The [Codex acceptance test](../../scripts/build/projects/codex.acceptance.ts) runs against the installed Codex CLI 0.177.3 on macOS. It starts the app server with an empty temporary home. The sandbox permits outbound connections only to the disposable connector socket and one local response simulator. It uses ephemeral read-only threads, a synthetic Git repository and a private PostgreSQL database.

The first thread discovered only the two read tools. It retrieved the project brief and the approved rule, reason and source. An exact retry kept one receipt. Correcting the rule invalidated that receipt without changing the feature version. A fresh thread retrieved decision 2.

The [first question](#use-an-approved-rule-in-the-first-question) test then introduced a correction between two reads of decision 2. The host withheld that question. A fresh thread sent decision 3 and the exact question once to the simulator. The test inspected the actual request body. The console also sent questions with and without [project context](#include-the-goal-and-related-work). It withheld a later reply after device revocation. Revocation blocked a new submission, a fresh read and a retry. Only a separate reporting device supplied example work and checks.

Run on a Mac with a trusted Codex executable and the local test database tools. The test requires the experimental app server interface and macOS sandbox support. It fails if the prerequisites are missing.

```sh
NODE_ENV=test DEARBUILD_TEST_CODEX_BIN="$(command -v codex)" \
  DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --import tsx --test scripts/build/projects/codex.acceptance.ts
```

### Use an approved rule in the first question

The [host adapter](../../scripts/build/projects/first-question.ts) is for an independent project with its own trusted Codex app server. An operator must enroll a separate external device with **read-guidance**. The host can also enable **read-context**. Use only this device on the server. Keep other tools, accounts and private files outside the session. Use a dedicated checkout. The Git checks verify the repository root, origin and commit. They do not verify uncommitted content.

1. Let the owner choose the project, feature, version, question and approved model destination. Keep the approved request outside model control. Supply the actual repository and revision from the authorized project map.
2. Provision the [first-question ledger](../../scripts/build/first-question-ledger.ts) once in a separate private host directory. Keep its generation in the original enrollment. Reopen that ledger on restart. Never replace a lost ledger or restore an older copy under the same grants.
3. Give `host.current()` one short-lived owner authorization. Include the approved input, absolute checkout root, expiry in Unix milliseconds, pinned generation and separate approval and reservation UUIDs. Keep both UUIDs stable across restarts. Abort `host.revoked` on access loss. Keep authorization, device configuration and ledger access outside the model session.
4. Call `startProjectQuestion(host, input)` with the ledger and an exclusive app server RPC connection. Give the RPC client finite deadlines. Reject requests to run additional commands. The adapter opens an ephemeral read-only thread. It checks the provider, model, tools and sandbox. Keep the app server private until the handoff finishes. Ephemeral threads report their current status without a turn history.
5. A `started` result identifies the accepted turn. Use the same app server to observe completion. A `withheld` result means the adapter issued no turn in this attempt. A missing reply after submission gives `uncertain`. Inspect the original thread. Never send the question again automatically.

The host records digests of the approval, reservation, thread and read event in one SQLite transaction before submission. A collision stops the send. The ledger stores no question, rule or credentials. An interruption after this transaction can consume an approval even when the question never arrived.

The optional `checkout` field on a v1 guidance read contains project, repository, revision and harness. The connector checks all four under the same project lock as the feature and rule. Rechecking the same event requires the same decision. A corrected rule, changed project map or lost grant stops the read. The host sends only the selected evidence and question in the user message. The project service never receives the question. A later registration can use the bound receipt under the usual limits. Earlier clients can still omit the field.

This is a point-in-time check. An owner can revoke access after the final read. A recipient can retain information already sent. The host must authorize disclosure separately. This adapter does not authorize edits. The [optional console connection](#ask-codex-about-a-decision) stays off by default. The test uses synthetic authority. A real deployment still needs independent owner authentication, protected enrollment, account isolation and a real second repository.

The local run passed 42 checks with zero skips. It included the five independent project test files, the Codex acceptance test, the [ledger tests](../../scripts/build/first-question-ledger.test.ts) and three new-conversation database suites. The [host tests](../../scripts/build/projects/first-question.test.ts) reopened the ledger after a lost reply. Reusing the approval or reservation did not send a second prompt. The device tests checked both harness labels and older requests without the checkout field. Strict TypeScript passed on the eight changed TypeScript files and their imports. Prisma retained the existing `SetNull` warning.

## Owner example from a goal through recovery

The [recovery test](../../scripts/build/projects/connector.db.test.ts) uses two isolated sample projects. The names and rules below belong to that fixture. They carry no authority in Estio or Substo.

1. Alice wants owners to find saved work. Success means one result. She confirms the proposed Library page and names the feature **Upload**. She later renames it **Add source**. Its purpose stays **Save one copy**.
2. Alice grants a device access to her project. Beth uses a different project. Both register **Check Library** with the same event ID and thread name. Each project records one receipt. A retry in either project returns its own receipt. A reported check of the title supplies evidence for the title only.
3. Alice renames the feature **Current sources**. The original feature ID stays in use. On version 3 she approves **Keep one copy**. She then approves **Keep one source and all notes**. The second interview supplies the citation. The reason is to protect notes.
4. Work text expires under the retention policy. The project keeps the event ID. The operator backs up the projects without logins. The operator stops both adapters, restores into an isolated database and runs the [recovery procedure](#recovery). Both projects stay paused. The old session fails.
5. The operator verifies and restores only Alice's membership. Alice checks the feature and both versions of her rule. Beth's project stays closed. Alice pairs a replacement, grants access to guidance and resumes her project. The previous device fails even with the current policy generation. The replacement can read decision 2 for version 3 with its reason and citation.
6. Alice compares the old work ID against her export. The replacement cannot claim the previous device's receipt or attach feedback to it. The original entry stays redacted. A genuinely new request, **Verify retained notes**, gets a new ID. Its retry returns one receipt. Disconnecting the device stops further reads of that receipt.

For a rollback, stop both adapters and preserve the ledger. Reconcile event IDs with the last trusted receipts before resuming. Never issue a new ID to retry an uncertain request. Two different IDs can create two records even if the request text matches. This service records work and evidence. It cannot dispatch a coding task.

### Recovery verification on 22 December 2026

The original connector rejected the reused ID with PostgreSQL error 23505. The HTTP and MCP adapters already hid that error. The connector now returns the same generic refusal internally without raising a database error. An authorized device can still recover its own unchanged receipt.

At `5372e7e7a`, the three project tests and 11 release evidence tests passed without skips. Strict TypeScript passed for 263 changed files and imports with a private Prisma client. The instrumentation entry was excluded. The test used disposable PostgreSQL, local sample repositories and simulated clients. No live device or account was enrolled.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py scripts/build/projects/*.test.ts lib/build/release-evidence.test.ts
```

## Check a work receipt after a restore

In the private project console, open the project as its owner. Expand **Recent project work → Find a work receipt**. Enter the registration event ID from the agent's original `register-work` request. Choose **Check receipt**. Keep the same ID even when two requests have identical titles. The ID from a guidance read or reported check identifies a different event.

The console checks one project and one registration. It works while the project is paused and after a device is revoked. It keeps unsaved feature edits. It sends no prompt, registers no work and issues no device access.

For retained work linked to a decision, the receipt shows the original feature revision and decision number. **Earlier guidance** means that the registration no longer matches the current feature or decision. Finish any unsaved edits before following the feature link. Select **Open** beside the feature name to check the latest rule, its reason and source. The link follows the same feature through a rename. Expired and unlinked records have no decision link.

| Result | Next step |
| --- | --- |
| Work registered | Compare the connection type, time and outcome with the original request. Check the current decision before continuing. Registration alone cannot confirm implementation or release. |
| Text expired | Match the original event ID and time against the trusted receipt. The console keeps the connection type and hides expired text. |
| No matching registration | Check the project and event ID. A restored copy can predate the request. Reconcile with the original connection before any retry. |
| Cannot confirm | Reopen the project with current owner access. Check the same ID again. |

Keep both devices paused during recovery. Use the private export only when you need a wider comparison. A second project can use the same event ID independently.

The private console shows the latest retained check for that registration, including the reported result, short commit and date. **Latest feedback** shows only the time. The receipt omits the feedback and check text. A newer failure replaces an earlier pass in this view. Compare the commit with the checkout before continuing. A backup may omit later reports. An expired registration hides its reports even when a newer check still exists.

The [local recovery test](../../scripts/build/projects/work-receipt.db.test.ts) restored two registrations with the same title from a PostgreSQL backup. The phone view showed the corrected failure for one registration and a pass for the other. Both devices stayed revoked. The [console test](../../scripts/build/projects/console.browser.test.ts) also found the latest result outside the 20 most recent registrations.

### Receipt verification on 24 December 2026

The [restore test](../../scripts/build/projects/work-receipt.db.test.ts) started two local MCP processes with T3 and external profiles. Both read one project decision. They submitted the same registration ID concurrently. One succeeded. The other connection used its own ID for a separate registration. A correction blocked new work against the original decision. An exact retry recovered the original receipt.

After a private backup and restore, the earlier login failed. The operator restored only the owner's membership. Both devices stayed revoked. The owner recovered both receipts by ID while the project stayed paused. Both registrations showed earlier guidance. No Build job or conversation started.

The [project isolation test](../../scripts/build/projects/connector.db.test.ts) checked matching registration IDs across two projects and expired text before and after the retention sweep. The [phone test](../../scripts/build/projects/console.browser.test.ts) checked a registration outside the latest 20, draft preservation, keyboard use and reviewer denial. The event and audit counts did not change during lookup.

All 25 project checks, focused strict TypeScript and Git whitespace checks passed. The run used offline Chrome, synthetic accounts, local Git and disposable PostgreSQL. It did not enroll production devices or contact a model. As with other private console views, a result already displayed can remain visible until the next access check.

## Link work to a decision

Use this procedure in the independent project console. The Estio pilot has its own workflow.

1. Grant the device both **read-guidance** and **register-work**. Negotiate both for this connection.
2. Read the feature by its ID and version. Check the decision, reason and source. Stop if the decision needs review.
3. For work that follows a current decision, send the following optional field in the version 1 registration. Copy the event from the guidance read into `receipt`. Supply a new event for the registration.

```json
{
  "basis": {
    "feature": "a22ed150-2a54-4343-a5fa-e6f62391b0fb",
    "version": 3,
    "number": 2,
    "receipt": "1ee3bcc8-0abd-4ead-abe8-d7fa2d3dc761"
  }
}
```

The example IDs are fictional. Both HTTP and MCP use this shape. The read expires for new work after 15 minutes. The service checks the same project, repository, device, harness, policy generation and complete decision under the project lock. An earlier decision cannot authorize a fresh link. The service does not check whether an external agent complied with the decision.

Retry an uncertain submission with the same registration event and body. A corrected rule does not invalidate the original registration receipt. Check the current rule before continuing. Never remove the link to work around a refusal. Older devices can register unlinked work. A matching title or discussion never creates a link.

Open a project to see its 20 latest retained registrations. Open a feature to see its own 20 latest registrations, including work under a previous name. Expand a row to compare the original decision number and feature revision with the latest records. The latest feedback and the latest reported check can come from different times. A reported pass does not establish deployment. Reopen to refresh. Use [Find a work receipt](#check-a-work-receipt-after-a-restore) for an earlier registration.

Only the owner sees this section. The console excludes expired registrations before the retention sweep runs. It also excludes feedback and checks for those registrations. A device revocation stops new submissions. It preserves earlier reports until expiry.

### Verification on 22 December 2026

At `a1424494a`, the three project journeys and 11 release evidence tests passed without skips. Use the recovery verification command above. The Chrome test exercised a 390 px owner view and a 1400 px reviewer view. An earlier linked registration remained visible on the feature after 20 newer unrelated registrations. A renamed feature and withdrawn rule showed the earlier decision. The owner saw the latest failed check. The reviewer received no work data.

The restore test registered **Verify retained notes** against decision 2 for version 3. The second project stayed closed. Two local MCP client profiles used the same test driver. Tests used temporary keys, sample repositories, and a disposable database. No live accounts, T3 tasks or installations changed.

Strict TypeScript passed for 291 changed files and their imports with a private Prisma client. The instrumentation entry was excluded. The existing Prisma SetNull warning remains.

## Ask Codex about a decision

Open a feature with a current decision as its project owner. Expand **Ask Codex about this decision**. Check the named model and provider. Enter one question and choose **Send question**. Codex receives the decision, reason, source and question. It can read project files. Each submission opens a new read-only conversation. This does not start a Build job or change the Estio relay.

The [console](../../scripts/build/projects/console-question.ts) checks the owner, project, checkout, device and exact rule before sending. The offer expires after five minutes. It accepts one submission. Only the completed answer for that turn appears, as plain text with the original decision number and source. A change to the decision or access can withhold the answer. Closing the window cannot recall a question already sent. After an uncertain reply, check the device records before making a new request.

### Include the goal and related work

1. Select **Preview goal and related work** inside **Ask Codex about this decision**. This option requires both read permissions.
2. Check the goal, success measure, feature purpose, requested outcomes and reported checks. Select **Include this context in my question** to add the displayed evidence to this prompt. Each new question starts with the box clear.
3. Send the question. Expand **Goal and work sent with this question** to compare the answer with the evidence.

The [preview](../../scripts/build/projects/question-context.ts) considers the 20 most recent retained registrations for the exact feature. It includes up to three linked to the current feature revision and decision. The latest reported check for each registration appears only if its commit matches the approved checkout. An older commit gets a separate label. A reported pass cannot establish deployment or prove that a thread remains active.

The console adds only the approved projection to the prompt. It excludes private feedback, thread references, device identifiers, checks from other commits and unrelated registrations. Inspect the visible text before sending. The model can also read project files and use its existing read tools. This choice adds no connector permissions.

The host verifies the project map through the enrolled device. It checks both read receipts, owner access and current reports before releasing the prompt. If the displayed work changes first, the console keeps the unsent draft and clears the checkbox. Review the updated details before sending. Access loss can close the view. A later report can withhold an answer but cannot recall a submitted question. No automatic retry occurs.

The local database adds an `included` flag to the receipt table. Earlier records keep the value zero. The consent fingerprint covers the approved projection when present. Receipts show whether the owner included the goal and work. They store no work text.

### Check a question after a restart

Sign in on the same computer. Open the original feature and expand **Recent Codex questions**. The latest 20 approvals appear first. Check the decision number, feature revision, model, provider and approval time. The console can read these receipts when the local Codex server is offline. Keep the same protected question configuration and ledger.

| What the console reports | What happened |
| --- | --- |
| Delivery is unconfirmed | The console recorded approval and spent the authorization. Codex may have received the question. |
| Codex accepted the question | The server acknowledged that turn. The console did not record a complete answer. |
| Codex completed the answer | The console received the final message and completion for that turn. A later access check can still withhold the answer. |

No status starts another question. An absent receipt cannot prove that a question was never sent. For example, an earlier client could spend a grant without recording a receipt. Do not retry an uncertain question automatically.

Only the original owner with the same active project membership can see these records. A device revocation blocks new questions. A reviewer cannot read the owner's approvals. A replacement membership starts with a separate history.

The [local receipt store](../../scripts/build/projects/question-receipts.ts) adds a table and indexes to the existing private SQLite ledger on first use. Each approval and its four replay keys commit together before submission. A fingerprint binds the exact question, approved decision, destination, device and repository version to that claim. The ledger contains no question or answer text. This is a local audit record. It cannot prove who physically used the account or what the provider retained.

Receipt metadata expires under the project retention period at approval. Opening the project also applies any shorter current period to that membership. The console purges expired rows on setup and project reads. An offline computer can retain expired rows until the next check. Deleting a receipt never releases the permanent replay keys. The project database export excludes the local ledger. Do not restore an older ledger into an active enrollment.

### Optional operator setup

1. Follow the [independent enrollment procedure](#use-an-approved-rule-in-the-first-question). Use a separate, restricted Codex environment. Keep the console database login, owner credentials, ledger and unrelated files inaccessible to the model. Do not connect a shared interactive server.
2. Start the dedicated server with `codex app-server --listen unix:///absolute/private/path/codex.sock`. Restrict access to the console and the operator. The [connector](../../scripts/build/projects/console-channel.ts) checks the directory owner and pins the socket. On macOS it also checks the private Codex daemon directory and the target of the generated link. The console must have permission to connect.
3. Give the console account a private JSON file with mode `0600`. Set `DEARBUILD_PROJECT_QUESTION_FILE` to its absolute path for the console process only. Use the exact field names below. Replace all sample values with the approved enrollment. Use the generation returned by `provisionFirstQuestionLedger`, separate from the device policy generation.

```json
{
  "user": "sample-owner",
  "project": "project-e314b0ae-1e28-4e42-885c-bea3a3917193",
  "device": "8bdc37ac-ec1f-42bd-a277-55b2004d5a28",
  "provider": "fixture",
  "model": "local-test",
  "root": "/absolute/private/checkout",
  "ledgerDirectory": "/absolute/private/ledger",
  "generation": "eb2078ab-e967-45e8-843c-215181f235c9",
  "socket": "/absolute/private/path/codex.sock",
  "socketUid": 501
}
```

4. Start the usual signed-in `console` command. Opening the feature sends no model prompt. If the socket is unavailable at startup, the console remains available without questions. Close the console and remove the setting to disconnect. Stop the dedicated server separately.

### Console verification

The [offline journey](../../scripts/build/projects/codex.acceptance.ts) used two isolated Codex processes, temporary credentials, a simulated model and disposable PostgreSQL. At 390 px, Chrome submitted one question by keyboard and displayed the literal answer and source without horizontal overflow. At 1360 px, a changed decision blocked a stale question. Revoking the device before the next reply prevented display. The connector recorded no work. The [reply checks](../../scripts/build/projects/console-question.test.ts) excluded other turns, commentary, tool results and incomplete replies.

The combined run passed all 44 checks in 11 files with zero skips. Strict TypeScript passed on nine changed files and imports. The existing Prisma `SetNull` warning remains. No live model or production account participated. The test created its own private channel. It did not install a persistent service or verify access across separate operating system accounts.

The subsequent receipt run passed all 47 checks in 12 files with zero skips. This count includes the earlier 44 checks. Strict TypeScript passed on ten changed files and their imports. The [interruption tests](../../scripts/build/projects/question-receipts.test.ts) stopped a process after each delivery stage. A fresh reader saw the last recorded stage and refused replay. A rejected receipt insert rolled back all four claims. Shorter retention removed the receipt and preserved the replay protection.

Chrome checked the empty and populated disclosure by keyboard at 390 px. After device revocation, the test stopped the Codex server and opened a new 1360 px console session. It found two receipts, newest first. The correction that blocked submission created no receipt. Neither private question nor the answer reappeared. The reviewer received no owner controls. With an unavailable ledger, project access still worked and the console withheld the invitation.

### Goal and work verification

The [expanded Chrome journey](../../scripts/build/projects/codex.acceptance.ts) compared two actual prompt bodies at the loopback simulator. The first excluded optional evidence. The second included the goal, success measure, feature and a reported failure on the approved commit. A separate signed reporting device registered two outcomes and supplied feedback and checks. Only the linked outcome appeared. Neither the private comment nor the check on a different commit reached the prompt.

At 390 px, changing a check before submission blocked the send. The first draft recovery test could not find the prefilled field by its exact label. Giving the textarea a separate label fixed the lookup. Chrome verified the exact unsent text, focus on the warning and a cleared consent box. A later feature decision excluded the earlier work. At 1360 px the restarted console displayed three receipts. Only the middle receipt indicated that the owner included the goal and work.

All 50 checks in 12 files passed without skips. Strict TypeScript passed on nine changed inputs and imports. The [adapter checks](../../scripts/build/projects/first-question.test.ts) refused an unapproved brief, missing context permission, a mismatched map and ambiguous feature identities. The [upgrade check](../../scripts/build/projects/question-receipts.test.ts) preserved old claims without adding consent. The existing Prisma `SetNull` warning remains. No live model or native T3 thread participated. The reporting device used the T3 protocol label in a fixture.

## Share a feature in the project console

[Distinguish matching project and feature names](../2026-12-24-dearbuild/project-identity.md) before opening a decision. Check the repository or reviewer reference, then the feature page.

1. Open a confirmed feature. Select **Copy feature link**. If Chrome blocks clipboard access, copy the selected text.
2. Give the link to a project member. In their own signed-in console, open **All projects → Open a feature link**. Paste the link and select **Open feature**.
3. Check the current feature name, revision, purpose and decision. Select **Back to project** to browse the other features.

The link contains the project ID and stable feature ID. It contains no session, repository path, rule or work record. It works inside the independent console. It does not open a public website. A rename keeps the same link. A withdrawn decision stays withdrawn. Each visit checks current membership. Only the owner sees private work and device controls.

The [Chrome journey](../../scripts/build/projects/console.browser.test.ts) copies a reference from a phone layout, renames the feature and opens it from another local session. The recipient cannot open it before invitation, after removal or with a different project ID. The test refuses an external address. The selected feature appears before the 17-item collection. The test also checks manual copy when the clipboard is unavailable. It intercepts clipboard writes and leaves the Mac clipboard unchanged.

At `814453ac8`, all 14 focused project and release evidence tests passed without skips. The scoped TypeScript check covered 292 changed files and imports with a private Prisma client. It excluded root instrumentation. Verification used disposable PostgreSQL, Chrome at 390 and 1440 pixels and synthetic accounts. These independent console changes follow the earlier full run. Real directory access and a second physical device remain unverified.

## Review the first page map

Select an approved repository under **Add project**. Enter the audience, intended result and success test. Select **Preview pages**. Check the repository and commit. Review the routes before you select **Register project**. The project starts paused.

The [independent scanner](../../scripts/build/projects/project-pages.ts) reads names from the approved Git tree. It proposes conventional Next.js pages with `.js`, `.jsx`, `.ts` or `.tsx` extensions. It checks `app` and `pages` separately. A root directory takes priority over its counterpart under `src`. For example, a project can use both `app/catalog/page.tsx` and `src/pages/help/index.js`. The console proposes **Catalog · /catalog** and **Help · /help**.

The preview preserves dynamic route patterns. It omits App Router groups from the address. It skips private App folders, parallel panels, intercepted routes, Pages API handlers, framework files, declarations and symbolic links. Uncommitted edits stay out. The scanner does not load project code, configuration or rewrites. The list cannot prove that a page is deployed or visible.

| Preview | Owner action |
| --- | --- |
| Commit has no files | Register the empty project and add features without page links. |
| No recognized pages | Check the selected repository. Other frameworks and custom file layouts can produce an empty list. |
| Some names could not be mapped | Review the remaining proposals. Unsupported file names stay private. |
| Duplicate route | Keep one page for each address. Check route groups and index files. |
| Inconsistent parameters | Use the same parameter name at the same position under a shared parent. Use distinct names within a single route. |
| Conflicting catch-all routes | Put the catch-all last. Use one pattern per parent. An optional catch-all already includes its parent page. |

For example, `/catalog` and `/catalog/[[...parts]]` both match `/catalog`. To keep a separate parent page, use `/catalog/[...parts]` for its children. The console identifies the conflicting routes. It blocks registration and page updates until you resolve the conflict. Keep any existing feature links to the affected routes. A conflict alone does not remove a page.

Use the next approved commit to update an existing project. Installing the scanner does not replace a saved map or change a device's permissions. The Estio operator map uses its existing reader.

### Find features by page

Use **Find a feature or page** to search names, purposes, routes, current decisions and reasons. A match on a decision shows the rule or reason under the feature. Open the feature to check its current revision and source. A correction replaces the earlier search result. Withdrawn rules and decisions that need review remain available in the feature history.

The search uses the project already open in the console. It ignores case. A matching feature also shows its page. Each count includes all confirmed features on that route, even when the search hides some features. The device map stays separate. Devices still need guidance access to read a rule.

Select **Unlinked pages only** to find pages without confirmed features. Open a page to see every confirmed feature on its exact route. Check the purpose when names repeat. Open a feature to see its current revision and decision. The console checks access again when you open the page or feature.

Only owners see **Add feature to this page**. This moves focus to the feature form. Check the page and purpose before you confirm. Browsing, searching and opening the form save nothing.

The [console test](../../scripts/build/projects/console.browser.test.ts) reproduced the missing page detail before this change. It then verified a phone owner and desktop reviewer with two features named Product search. Both links kept their identity. Correcting one feature removed only its warning. The other warning still blocked the update. The saved commit and decisions stayed unchanged during correction.

The project suites and release evidence tests passed all 38 checks with zero skips. Strict TypeScript passed on 125 changed inputs and imports. This local run included the separate Home shortcut in a temporary test tree. It used offline Chrome, synthetic accounts, local Git and disposable PostgreSQL. Prisma retained the existing `SetNull` warning. Live enrollment and physical devices were outside the test.

### Independent map verification

The [three scanner tests](../../scripts/build/projects/onboard.test.ts) failed on the earlier reader. The [Chrome test](../../scripts/build/projects/console.browser.test.ts) reviewed an empty commit, a repository without recognized pages and two conflicting catalog files. Registration remained disabled for the conflict. A later preview offered Catalog and Help. It excluded the parallel filter panel and the private API file. The database had no project profile before the owner confirmed.

After a map update, the reviewer saw exactly Catalog, Help, Orders and Returns. The [upgrade test](../../scripts/build/projects/page-map.db.test.ts) verified the saved map and a new JavaScript route from a device. The previous negotiation failed. The earlier map stayed available in the private history.

All 19 tests in the eight project suites passed with zero skips. Strict TypeScript passed for seven changed inputs and imports. The run used synthetic Git repositories, local Chrome and disposable PostgreSQL. Prisma retained the existing `SetNull` warning. It did not enroll a live device or call a model.

```sh
python3 -B scripts/local-heavy-work.py run typecheck python3 -B scripts/test-dearbuild-combined.py scripts/build/projects/*.test.ts
```

## Review a new repository commit

This applies only to the separate project console. New independent installations include [page-map.sql](../../scripts/build/projects/page-map.sql). For an earlier installation with decision support, stop both services and back up the isolated database. Run this file once as its operator with `psql -X -1 -v ON_ERROR_STOP=1` against the dedicated socket and `dearbuild_projects`. Do not apply it to Estio. The services check the history table and role permissions on connection.

1. Check the trusted checkout and its remote. Pin the approved commit in the owner's directory source. Keep the existing repository and site identity.
2. Open the project as its owner. Select **Review page changes** above the search field. Compare the saved and proposed commits, added routes and removed routes. The reader uses committed file names. A page list cannot establish deployment or behavior.
3. Resolve duplicate routes in the source before confirmation. For each missing page, open the affected feature by name and purpose. Select **Go to feature editor**. Choose a remaining page or **No page**. Review and confirm the correction. Repeat **Review page changes**. The update stays unavailable while any feature links to a missing page. A changed feature can require a separate decision review.
4. Select **Update page map** within five minutes or return to the project without saving. The console repeats the repository and permission checks. Another update or a changed source cancels the offer. After an uncertain response, reopen the project and check **Saved commit**.
5. Replace the connection profile on each authorized device. The update invalidates the previous generation and previous page links. The owner can export earlier maps. Feature links, decisions and work history remain intact.

The operator controls which commit is available. The comparison also permits a deliberate return to an earlier commit. The console does not fetch files, run the project or enable a paused connection.

### Page map verification on 22 December 2026

At `84b214bb3` all 14 project and release checks passed with zero skips. Strict TypeScript passed for 293 changed files and imports, excluding the root instrumentation entry. The [Chrome journey](../../scripts/build/projects/console.browser.test.ts) used a 390 px viewport, local Git commits and disposable PostgreSQL. It rejected a missing linked route, a changed commit, a reviewer and a second approval. The reviewer reopened the original feature with the new page list. The export preserved the original commit and the decision records did not change. The connector could not read archived maps. The console could not delete them.

The [populated upgrade](../../scripts/build/projects/page-map.db.test.ts) at `42188ee92` reconstructed the earlier isolated schema. It verified that both services refused to connect before the upgrade. The original map remained readable until owner confirmation. The previous profile and the previous device negotiation then failed separately. A new negotiation returned the updated commit and route. The original route remained in the archive.

A real second repository, signed-in accounts and physical device replacement still need separate acceptance.

At `59e7d5537` the upgrade test verifies the response type before it reads the page list. All 15 project and release tests passed with zero skips. Strict TypeScript passed for 294 changed files and imports with the same instrumentation exclusion. This rerun includes the earlier 14 cases.

### Page conflicts on 24 December 2026

At `bf8164211` the [preview regression test](../../scripts/build/projects/onboard.test.ts) returned 13 conflicting page proposals. The corrected scanner excludes the affected routes and keeps six compatible routes. A separate local comparison agreed with the Next.js 15.5.10 route matcher on all 4,186 single routes and route pairs. It covered a root page and one or two levels of static, dynamic and catch-all segments. The check compared acceptance only. Applications with custom routing still need review.

The [owner journey](../../scripts/build/projects/console.browser.test.ts) blocked a conflicting Catalog registration in Chrome and a direct confirmation through the handler. On a saved project the same conflict withheld the update and kept both feature links. The owner could still review an actual removal and confirm a corrected map. The original decision history stayed intact.

All 24 project checks passed with zero skips. Focused strict TypeScript passed. The run used synthetic Git repositories, simulated identity, offline Chrome and disposable PostgreSQL. It did not enroll an external project or change the Estio dashboard.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py scripts/build/projects/*.test.ts
```
