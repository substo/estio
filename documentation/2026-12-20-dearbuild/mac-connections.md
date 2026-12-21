# Use one Mac with several Locations

## Platform

Estio hosts the Platform dashboard for both editions. A Substo Location administrator can open it from the CRM dashboard. The shortcut opens a new tab without forwarding account or Location details. Estio checks its own platform role and rejects impersonation. An existing Estio browser session can satisfy sign-in. A matching email on Substo grants no access.

Use the edition filter to narrow the Location list. The totals always include both editions.

## Pair another Location

Use the updated Companion checkout on the Mac. Keep the primary pairing in place. Sign in to the target site and select the target Location. Open **Settings → Devices → Computers → Use an existing Mac for another Location**.

For Estio, run the following command from the checkout.

```sh
npm run start:studio-companion -- pair --additional --origin https://estio.co --name 'My Mac'
```

For Substo, use `https://substo.com` as the origin. Verify the business, site and pairing code in the approval window. Approve only the intended connection. Run the exact install command printed after approval. Keep the device ID with the command.

Each connection has its own LaunchAgent, private configuration, log and Keychain service. Repeat the approval for each Location, including two Locations on the same site. The initial pairing command refuses to overwrite an existing primary configuration. Reserve `pair --replace` for intentional replacement.

Open **Setup and checks** on the new device. Select a text provider. Enable **Text work** and save. Enable processing separately. Pause or remove the connection from that Location to stop new work. Provider sign-in and provider allowance belong to the Mac user. Signing out of a provider on the primary connection affects all connections.

Additional connections support text jobs, Library summaries and connection checks. They use the existing subscription adapters and Location routing rules. A connection cannot use another Location’s API keys or grants. Existing fallback and spending rules still apply. Additional connections do not run provider login commands, repository scans, model installs, video processing or browser automation.

## Stop a connection

Replace DEVICE_ID with the additional device ID. Keep the profile option on every command. Omitting it targets the primary agent.

```sh
bash scripts/studio-companion-launchagent.sh status --profile DEVICE_ID
bash scripts/studio-companion-launchagent.sh uninstall --profile DEVICE_ID
```

Uninstall stops the local agent. Use **Remove Mac** for that connection to revoke server access. Uninstall retains the private profile and Keychain entry. Disable the additional agents before rolling back to a checkout without profile support.

## DearBuild

Ask AI uses the Estio owner’s separate T3 Code relay. Its connection status is independent of every Studio pairing. The updated relay supplies [planning checks](ask-ai-tasks.md#automatic-planning-checks) without granting shell permissions.
