# Studio Trends Phase 5 operator notes

## Release and migrations

Hand off the verified checkpoint through the canonical release workflow. The release keeper deploys the clean, fetched tip of `release/studio-go-live` with the owned migrate-only command. Confirm the serving revision and build ID in the release manifest after the soak. [Canonical release workflow](../release-workflow.md)

The candidate retains the Phase 4 baseline through `20261219302000_studio_trends_recommendation_preferences_feedback`. Prisma applies the five Phase 5 migrations in this order.

| Migration | Purpose | Verified SQL blob |
| --- | --- | --- |
| `20261219303000_studio_trends_device_grants` | Owner grants, limited leases, stop and revoke | `aa904a703b3f43638d07b5ffb27f09db3530df6e` |
| `20261219304000_studio_trends_mac_browser` | Mac browser protocol, profile fences and link sharing | `c8e86b81b089725e463686b20b2f13f9fa6c87b6` |
| `20261219305000_studio_trends_relay` | Restricted relay leases and Android version floor | `55cfa7596d8c9467070502dcb8ba86aa6685a488` |
| `20261219306000_studio_trends_cloud_browser` | One-time claim and binding for a document-only visit | `1ab14aa1ca6163b5700bc1b893f463487f2542ec` |
| `20261219307000_studio_trends_processing` | Confirmation receipts and evidence, claim and completion fences | `cf20e36b0fe341f19df5314e1766a988ad26fc9e` |

Check that Prisma records each migration successfully before cutover. Stop the release on a migration failure. Preserve the failing output, live manifest and database state. Investigate through the release keeper before any retry or migration resolution.

## Client versions and distribution

| Client or path | Requirement and rollout status |
| --- | --- |
| Mac companion | Distribute the verified companion code from the canonical release source as `studio-companion-110`. The updated companion reports browser protocol 1 and relay protocol 1. Its heartbeat also carries private subscription allowance reporting. |
| Mac Send to Trends | The server requires `trends_browser` protocol 1. Use the dedicated Trends Chrome profile. A Mac can submit one selected link with `trends-send`. An approved local browser read additionally needs a ready matching profile and an allowed platform operation. |
| Mac subscription processing | Use an owned paired Mac with processing and text enabled, the existing `studio.library_summary` handler and a supported native Codex or Claude subscription. Verify the advertised route, readiness and capacity. The browser and relay protocols provide separate capabilities. |
| Mac relay | The server requires `trends_relay` protocol 1. Keep remote execution blocked. |
| Android SIM Relay | The Phase 5 candidate is version name `1.1`, code `2`, with relay protocol 1 in the tunnel hello. The server requires version name `1.1` or later for Trends relay. Retain the existing signed distribution channel and package identity when approved for an update. No build was distributed or installed in T7. [Android distribution guidance](../../SIMRelay/simrelay-android/README.md) |
| iPhone and SMS-only devices | Keep the existing SMS and sharing functions. These clients have no Trends network routing capability. |

The web release and client distribution are separate steps. When authorized, update the Mac companion checkout and restart its existing LaunchAgent. Verify its new heartbeat before testing a Trends device feature. Older clients keep their existing compatible jobs and integrations. Check pairing and route permissions separately. [Mac setup and protocol](../studio-trends-phase5.md#subtask-2-record-mac-companion-local-browser)

## Activation gates

Keep the Phase 5 switches off at release. A switch enables its feature only with the exact value `1`. All authorization still depends on the active app, Location, direct membership and applicable device ownership.

| Scope | Switches and additional conditions |
| --- | --- |
| Base Trends | `STUDIO_TRENDS_ENABLED`, `STUDIO_TRENDS_LOCATION_IDS` and the Location or Brand Trends setting. Preserve previous approvals. |
| Device operations and Send to Trends | `STUDIO_TRENDS_DEVICES_ENABLED` and explicit IDs in `STUDIO_TRENDS_DEVICES_LOCATION_IDS`. Require device ownership, a matching operation grant, and the compatible client. |
| Local browser read | Also require `STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED` and verified permission for the operation and platform. |
| Device relay | Also require `STUDIO_TRENDS_DEVICES_DEVICE_RELAY_ENABLED` and `STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED`. Leave both off. |
| T4 document visit | Also require `STUDIO_TRENDS_DEVICES_CLOUD_BROWSER_ENABLED`, the relay gates and a matching Phase 1 capability record. Leave the cloud switch off. The capability register currently denies this route. |
| Transcript processing | `STUDIO_TRENDS_PROCESSING_ENABLED` and the base Trends gates. Require explicit transcript rights and one selected Mac, subscription and model. Keep the processing switch off until its own acceptance is complete. |

The gateway and web runtime must agree on device scopes and switches before any later remote approval. The existing gateway also serves WhatsApp and Studio YouTube. Keep that infrastructure running for its existing authorized uses when disabling Trends.

## Stop and rollback

1. Use **Stop** on the active session in **Settings → Computer → Trends devices**. Use **Disconnect Send to Trends** to revoke the specific grant. If needed, use the authorized scoped stop or revoke commands. These controls remain available while the new switches are off.
2. Clear the affected Phase 5 switch or remove the Location from its device allowlist through the owned release process. Keep `STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED` off. Apply matching scope at the gateway and in the web runtime.
3. Check that the session stops in the summary and that its Trends listener closes. The direct stop requests gateway close. The gateway also rechecks active leases. The existing Studio schedules cron sweeps expired leases. Check existing WhatsApp, SMS and Studio YouTube separately.
4. For a processing incident, turn the processing switch off. Check the intent and source after the lease fence runs. If execution is uncertain, review the saved source and receipt before taking another action. Retry a lost confirmation with the same request ID and body.
5. If code recovery is required, use the release keeper's owned rollback or a tested, canonical forward fix. Keep applied additive migrations and the ledger in place. Preserve imported sources, transcripts, grants and review history for recovery. Verify the serving manifest and both apps after recovery. [Release recovery controls](../release-workflow.md#release-procedure)

## Smoke paths

Run the first checks after the release with Phase 5 disabled. Run the enabled-path checks only under a later, approved acceptance session with designated test accounts and devices.

1. Open `/studio/library?view=trends` in Estio and Substo. Check the disabled or read-only states for the active tenant. In an authorized Trends Location, open a post by keyboard and verify link-only import saves or reuses one source without queuing a job.
2. Open `/settings/computer?from=studio&trends=1#trends-devices`. Check the scoped permission list, client version, online state and selected route. Under approval, pair a test Mac and verify Send to Trends, revocation and reconnection. Verify that revocation preserves previously imported sources.
3. Open `/settings/computer?type=mobile&from=studio`. Check the existing WhatsApp and SMS controls with their approved test devices. Check the Mac Computers view and an existing legacy Mac job separately.
4. In an approved processing test, open a Trends review and choose **Import and process**. Start with a permitted transcript and the selected test Mac offline. Observe waiting, reconnect the Mac and verify that the same route completes. Verify summary evidence in `/studio/library/<record-id>` and the independent review at `#knowledge`. Edit the transcript and verify that the old summary is identified as earlier evidence.
5. Use `/studio/content` only with authorized test footage. Check upload funding before upload. Verify **Storyboard → Transcribe on my Mac** and **Details → Footage transcripts**. The existing automatic hosted upload transcription can use a configured Location or Brand OpenAI key. [T6 paths and evidence](t6-ui.md)

T4 has a bounded, anonymous document-only visit. Keep remote execution disabled until interactive owner sign-in, Linux production isolation, platform capability, and real Mac and Android tests pass. Real processing, account sign-in, pairing, authorized uploads and user acceptance remain open. No switch or grant was activated in a live environment for this checkpoint. [T7 verification record](t7-verification.md)

## Interactive browser candidate

The interactive browser adds migration `20261219308000_studio_trends_interactive_browser` after the five migrations above. Keep the existing deployment and companion workflows. No client upgrade beyond the existing Phase 5 relay protocol is needed by this candidate. Keep both new gates off in every deployed process until Linux and provider acceptance passes.

On an authorized disposable Linux host, run the web process under a non-root account with local rootless Podman and resource limits supported by cgroups v2. Use the same host as the Trends gateway. Build the image locally from this checkout.

```sh
podman build --ignorefile scripts/trends-browser/container.ignore \
  -f scripts/trends-browser/Containerfile -t localhost/estio-trends-browser:fixture .
podman image inspect --format '{{.Id}}' localhost/estio-trends-browser:fixture
```

Record the image ID and the installed Chromium version. Set `STUDIO_TRENDS_INTERACTIVE_BROWSER_IMAGE` to the inspected `sha256:` image ID in the approved web runtime. Image pulls at session start are disabled.

Install a root-owned, non-writable-by-group-or-others seccomp profile at `/etc/estio/trends-browser-seccomp.json`. Base it on the target Podman default profile. Allow the user-namespace operations required by Chromium's sandbox. Verify that Chromium starts as the non-root user with sandboxing. Keep the container capability drop, no-new-privileges, private namespaces and network mode. Follow the [Chromium container sandbox guidance](https://playwright.dev/docs/docker) and [Podman run reference](https://docs.podman.io/en/stable/markdown/podman-run.1.html).

| Additional setting | Required value for later acceptance |
| --- | --- |
| `STUDIO_TRENDS_INTERACTIVE_BROWSER_ENABLED` | `1` on the web process and gateway. |
| `STUDIO_TRENDS_INTERACTIVE_ISOLATION_VERIFIED` | `1` on both processes after target Linux isolation acceptance. |
| `STUDIO_TRENDS_INTERACTIVE_BROWSER_PLATFORMS` | Explicit list of approved platforms verified on the selected route. An empty list turns the interactive path off. |
| `STUDIO_TRENDS_INTERACTIVE_BROWSER_IMAGE` | Local immutable image ID on the web host. |

The base Trends, Location, device, cloud, relay and remote-verification gates also apply. Keep the interactive route on the same HTTPS origin as Studio. Route its requests to one web worker for the life of each session. A request on another worker fails closed and the original worker ends the browser after the owner heartbeat expires. Configure the ingress and application logging to omit request and response bodies for the interactive route. Treat its keyboard input and display traffic as private session data.

Use the existing scoped device consent command to give a `cloud_browser` grant through the selected device. Use the owner's active provider `connectionId`, one platform and the grant's permitted hosts. The grant's list must include the provider start host and the required login and asset hosts. Keep the account, device and Location selection explicit. An unbound grant can only use the document path. The current capability policy for anonymous document visits remains separate.

1. Open Settings → Computer → Trends devices → My permissions. Select **Open cloud browser** on the approved grant.
2. Confirm the selected device and temporary browser consent. Select **Prepare session**.
3. For a Mac route, run the displayed `trends-relay --lease` command on that Mac. For an Android route, keep its existing Trends-capable relay online.
4. Select **Connect secure browser**. Sign in directly on the provider page in the private display. Use the touch keyboard if needed.
5. Navigate to one public post or profile. Select its link and confirm that it is public before sending it to the active Trends inbox.
6. End the browser or sign out on the provider page. Verify that the browser closes and cannot be reopened on the old lease.

Confirm there is no non-loopback interface or direct DNS route inside the target container. Exercise permitted login redirects and assets, loopback and private-address probes, DNS rebinding, tenant switch, relay loss, account disconnect, revoke, browser logout and host-process termination with synthetic fixtures first. Record successful sandbox setup and cleanup of the browser and its temporary state. Keep a platform off if its native login needs an unapproved host, popup, unsupported challenge flow or other capability. The workflow never changes browser security to make a provider accept it.

The session receives no persisted profile. The private display and owner inputs travel over the authenticated same-origin Studio endpoint and remain in memory. The Podman container uses a temporary Chromium profile and a single host Unix socket for its gateway connection. Only the canonical link explicitly selected for sharing can reach the inbox. [Candidate verification](t8-owner-browser.md)
