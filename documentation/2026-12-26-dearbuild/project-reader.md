# Check an independent project with a coding tool

Use the private **DearBuild Projects** window on the enrolled Mac. The hosted dashboard does not receive the project login, repository path or private key.

## Owner steps

1. Choose an approved repository under **Add project**. Enter the audience, intended result and success measure.
2. Select **Preview pages**. Check the commit and map. Select **Register project**. The project starts paused.
3. Select **Review reader**. Compare the public key with the operator's key. Select **Pair read-only tool**.
4. Select **Go to connection limits**. Check all existing devices. Clear **Pause all devices** only when they can all resume. Review the limits and confirm.
5. Open a page and add a feature. Open the feature to record and approve its decision.
6. Select **Save profile and check access**. The result shows the map size and the current rule received by the reader. A check uses up to three requests. No AI prompt is sent.
7. Select **Revoke device** to remove access. Confirm the change. Earlier copies cannot be recalled.

Use the same check after a policy or page map change. The owner must explicitly save the new profile. A failed check can leave a saved profile. Verify the device list before retrying. A previous check describes that specific read only.

## Recover a paired reader

Use the [isolated recovery procedure](../2026-12-21-dearbuild/project-service.md#recovery) before opening the restored project. The operator must compare the restored records with the last trusted permissions and receipts. Keep other projects paused. A backup can contain a key that the owner revoked later.

1. Open the authorized project. Confirm **Connections · Paused**. The previous reader must show **This key is unavailable**.
2. Have the operator provision a new reader in a separate private directory. Reopen the console with that reader.
3. Open the page and select the feature. Check its current decision, reason and source.
4. Select **Review reader**. Compare the public key and select **Pair read-only tool**.
5. Check every device and the request limits before resuming the project. Confirm the selected feature is still open.
6. Select **Save profile and check access**. Verify the decision number and text. A page count alone only proves access to the map.
7. Verify the old reader still cannot read the project. If the rule differs or the old device succeeds, pause connections and check the restored permissions.

### Recovery check on 27 December 2026

The [390 px Chrome journey](../../scripts/build/projects/reader.browser.test.ts) restored a private PostgreSQL backup taken before revocation. The operator restored access to the orders repository only. The previous login failed. The old reader remained unavailable. The owner selected **Catalog → Search** and checked the decision before pairing.

Initially, pairing cleared the feature link. A reader check could then confirm the map without checking the rule. The console now reopens the selected feature under current permissions after pairing and after a limits change. The link survived both actions. A fresh Claude Code session received the corrected rule, reason and source with the new profile. The previous profile failed in a fresh session. The running reader could neither replay an old read nor make a new one.

The first combined run timed out because the test queued a nested check behind its parent. After correcting that test, all six reader checks passed without skips. The other seven connector, device and console checks had passed. This used synthetic repositories, Chrome, two reader directories on one Mac and a local model simulator. A second physical device and a live owner repository remain unverified.

## Operator setup

Complete [isolation and access](../2026-12-21-dearbuild/project-service.md#isolation-and-access) first. Use a separate PostgreSQL database and login. Run the existing **socket** service with a private Unix socket named `connector.sock`. Keep the connector and console database logins separate.

For the local reader, use a dedicated empty directory owned by the console user with mode 0700. Set the following values outside the browser.

- `DEARBUILD_DEVICE_DIR` holds the absolute physical directory path.
- `DEARBUILD_READER_ACCOUNT` identifies the approved owner in the independent project directory.
- `DEARBUILD_READER_REPOSITORY` identifies the exact approved repository, such as `github.com/example/orders`.

Run `node --import tsx scripts/build/projects/device.ts init-reader` once. Give the owner the printed public key for comparison. The private key remains on this computer.

Set `DEARBUILD_PROJECT_READER_DIR` to the same device directory for the console. Supply `DEARBUILD_DEVICE_SOCKET` and `DEARBUILD_CONNECTOR_UID` for the private socket. Start `node --import tsx scripts/build/projects/service.ts console` with its approved login file. Without a local reader directory the existing manual pairing workflow remains available.

For multiple projects, set only `DEARBUILD_PROJECT_READER_DIRS` to a JSON array of absolute private directory paths.
Enroll each reader separately. Each key and each owner and repository pair must be unique.
The console checks enrollment when it opens a reader. A different project cannot reuse that reader.
Remove the old single-directory setting before starting the console. Both settings together prevent startup.

The check launches [the device service](../../scripts/build/projects/device.ts) over MCP standard I/O. It requires exactly two tools, `dearbuild_read_context` and `dearbuild_read_guidance`. For a separate local client, use `node --import tsx scripts/build/projects/device.ts mcp` in the trusted checkout with the same device directory, connector socket and connector UID. Withhold all database and console credentials. Never expose the console user's files to an unrestricted agent. A separate device or operating system user requires [independent pairing](../2026-12-21-dearbuild/project-service.md#connect-a-coding-tool).

## Verification

The [Chrome journey](../../scripts/build/projects/reader.browser.test.ts) creates two committed local Git repositories with overlapping routes. It registers both through the private console. It checks read access for one, refusal of a broader profile and revocation of a separate running MCP client. Replayed and fresh reads both fail after revocation.

Run the suite from the checkout with PostgreSQL 17 and Chrome available.

```zsh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 scripts/build/projects/{reader.browser,device.db,desktop.browser,console.browser}.test.ts
```

The accounts, Git remotes and PostgreSQL instance are disposable. No remote repository, physical second device, production owner directory or paid model participated.

On 26 December 2026 all seven checks passed with zero skips. Scoped strict TypeScript passed. The owner journey ran in headless Chrome at 390 pixels.

## Second coding client on the same Mac

The [optional Claude Code check](../../scripts/build/projects/claude.test.fixture.ts) uses the read-only profile paired in the 390 px project console. Run it on macOS with a trusted Claude Code executable and local test dependencies.

```zsh
export DEARBUILD_TEST_CLAUDE_BIN="$(command -v claude)"
test -x "$DEARBUILD_TEST_CLAUDE_BIN" &&
  NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --import tsx --test scripts/build/projects/reader.browser.test.ts
```

Check for all six passing tests. Without the executable setting, the base test runs alone. The fixture intentionally rejects two unsafe database bootstrap attempts. It then uses a separate disposable database.

On 26 December, Claude Code 2.1.353 received the selected project and current rule through MCP. The owner changed the rule in the console. The old event could no longer read either rule. A fresh client received only the replacement, reason and source. The owner retained the earlier decision. Revocation denied both the connected reader and a fresh Claude Code session.

Each invocation uses a temporary home. The macOS sandbox restricts network access to the disposable socket and local simulator. The simulator requests the two reads and checks what the client sends back. The test verifies delivery of guidance. It cannot establish how a real model uses it. No remote project, physical second device or paid model participated.
