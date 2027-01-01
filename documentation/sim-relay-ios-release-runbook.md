# SIMRelay for iPhone

## WhatsApp Web on iPhone, 1 January 2027

### Release and device status on 1 January 2027

Estio and Substo deployed the approval workflow in release `60d12f5e0`. Both installed apps use build 3 and separate credentials. The profiles expire on 8 January 2027. Both signed-in SMS Relay pages showed the phone as paired and accepted the line number. The live test did not establish delivery. Check the original conversation before any further test. The gateway had no active scope. No WhatsApp delivery was verified.

The release used migrate-only with no pending migrations. Green served the expected build. Blue retired. The first two samples showed two and four Estio request errors. The next two samples at 18:27 and 18:32 UTC had zero request errors in either edition. System Health confirmed two healthy samples. The separate backup warning preceded the release. Both signed-in sites showed Mac connected. Production dependency installation reported 63 advisories including three critical findings. No dependency changes were applied.

The Substo conversation recorded failure after the composer opened. Estio showed one queued request at the final check. Neither CRM confirmed submission. Do not retry without checking the original recipient and the phone first.

The native update at `655deff00` passed the Swift suite and the iOS device SDK type check. The iPhone 17 simulator on iOS 26.1 displayed a synthetic [inbox](2027-01-01-simrelay/carrier-inbox.png) and [conversation](2027-01-01-simrelay/carrier-thread.png) with the original SIM unavailable. The simulator used a separate fixture bundle and local records. The carrier signing check reported “No Accounts” and no matching development profile for `co.estio.simrelay`. This was a build tool result. It does not establish an Apple enrollment rejection. There was no physical carrier test.

The separate Estio carrier target opens **Messages** and groups SMS by the exact peer and SIM. Replies use the original line and call the carrier service directly. A changed SIM, a nonnumeric sender, or an MMS or RCS preview cannot start an inline SMS reply. Previously received messages stay on the phone after CRM disconnection. Messages written locally do not automatically enter the CRM. Only an authorized, matching CRM exchange can sync incoming SMS.

The Personal Team approval profiles lack carrier access. A signed carrier build still needs the Apple entitlement and the user must select it as the default carrier app. Only one app controls carrier messaging on an iPhone. The Substo approval app and Estio approval app cannot use the SMS inbox. Keep the two workspaces separate. Do not copy incoming messages into both.

The iPhone targets offer optional WhatsApp Web routing. The Estio browser uses the iPhone’s network for approved WhatsApp destinations on TCP port 443. WhatsApp keeps its own login and number. The phone does not expose a general proxy, Studio or Trends. Existing SMS pairings stay unchanged.

Keep SIMRelay open. The app reconnects when it returns to the foreground or the network changes. **Pause routing** persists across restarts. A QR scan can use [limited background time](https://developer.apple.com/documentation/uikit/extending-your-app-s-background-execution-time). The app stops that exception after 45 seconds or sooner if iOS ends it. The exception never starts a new background tunnel or authorizes SMS.

### Live acceptance procedure

1. Release the matching API, Settings, gateway and WhatsApp bridge together through the [release workflow](release-workflow.md). Use a separate Location and test WhatsApp account. Keep the existing Android route in service.
2. Enable Device SMS. Open **Settings → Connections → SIM Relay** as a Location admin. Choose **iPhone (user-approved SMS)** for the installed build. Select **Allow WhatsApp Web traffic through this iPhone for this pairing**. Generate a pairing code.
3. Enter the code on the phone first. Turn on **WhatsApp Web** and tap **Pair this iPhone**. The phone stores a signing key in its Keychain. An SMS-only code cannot enable routing.
4. Select the phone under **STO Secure Delivery**. An existing assigned phone must be disabled before switching to an iPhone. Never disable a live route for this test.
5. Check the [gateway configuration](whatsapp/multi-node-device-egress-runbook.md). With distributed routing enabled, authorize the exact Location, session, binding and gateway. A saved assignment can remain unavailable until this step succeeds.
6. Wait for **Connected** on the phone. Start WhatsApp Web sign-in in Estio. Tap **Prepare to scan a QR code** before opening WhatsApp on the same iPhone. Scan the Estio code under **Linked Devices** and return immediately. Request a new QR code if the time expires.
7. Verify the browser session becomes ready. Use an authorized test recipient to check delivery, replies and gateway traffic evidence. Confirm that locking the phone interrupts routing. Confirm that Estio blocks the route when the phone is unavailable.
8. Reopen SIMRelay. Verify reconnection, Wi-Fi to cellular changes, **Pause routing**, restart and **Resume routing**. Check **Reconnect STO** closes the old connection. Disable the test assignment and verify that a stale connection cannot return. Unpair the test device.

### Local evidence

- Xcode signed and installed the Approval build. A temporary signed test app on the phone checked Keychain operations, approval restrictions, stream handling and reconnection with simulated peers. The normal app was restored and launched. The carrier target built unsigned.
- The [Swift suite](../SIMRelay/simrelay-ios/SIMRelay/SIMRelay/Tests/run.sh) includes a local WebSocket server, signature interoperability, network transitions and QR expiry. Run it from the iOS project with the repository Node dependencies installed.
- The second verification run passed 105 SMS and CRM tests, 177 routing, Settings and session tests, and eight disposable PostgreSQL tests. These cover authorization, reconnect, revocation, stale assignments, relinking and duplicate prevention. They do not prove live carrier or WhatsApp delivery.

## Foreground SMS pilot implemented locally on 1 January 2027

Pilot two-way SMS on a dedicated business iPhone in Cyprus. Start with one active test SIM, a second phone and an isolated Estio Location. Keep Android in service until the pilot proves the required workflow. Keep the existing iPhone approval mode available.

**Physical acceptance is open.** Press Send once in Estio. Require exactly one recipient copy from the business number, then one reply in the correct conversation after refresh. Keep SIMRelay open. Confirm that locking the phone stops remote dispatch.

### Pilot setup

1. Use a dedicated test Location in Estio. Keep the existing Android phone on its own Location. The pilot cannot share a Location with another paired SMS device.
2. Install the matching server revision through the normal release workflow before testing. The app allows only `https://estio.co`. The approval release does not enable the carrier pilot grant.
3. Configure these server-only values together in the approved environment. Omit them to keep carrier mode off. Keep the actual values out of Git.

| Setting | Meaning |
| --- | --- |
| `SIMRELAY_IOS_LOCATION_ID` | Internal ID of one isolated Estio Location |
| `SIMRELAY_IOS_LINE` | Business SIM number in E.164 format |
| `SIMRELAY_IOS_PEER` | Different E.164 test number with an existing contact and conversation |

4. Enable Device SMS in the Location. Open **Settings → Connections → SIM Relay** as its admin. Select **iPhone (carrier SMS pilot)**. Check both numbers, accept the sharing disclosure and create a code.
5. Sign the [iPhone project](../SIMRelay/simrelay-ios/SIMRelay/SIMRelay/SIMRelay.xcodeproj/project.pbxproj) with the carrier entitlement. Install it on an eligible iPhone with exactly one active line. Select Estio as the default carrier app. Send a local test SMS from **Messages** and verify its number on the second phone. iOS service identifiers do not verify the phone number.
6. Enter the code in **Relay**. Choose **Carrier pilot** and confirm the selected SIM. Tap **Start relay**. Check the displayed sender and recipient before accepting. A cold start requires another explicit start.
7. Keep SIMRelay in the foreground. Open the approved conversation and select **iPhone SMS** with the correct number. A poll expires after 30 seconds. A queued send expires after five minutes. Scheduled sends and automatic fallback are disabled for this line.
8. Reply from the test number. Verify the same thread, one unread increment and no extra lead. Send STOP and confirm that the next send is blocked. Repeat with an interrupted result upload. Verify one recipient copy and reconcile uncertain results manually.
9. Pause and unpair the phone before retiring the pilot. Switch the default carrier app back to Messages. Unpairing preserves the local inbox. Remove the server grant. Do not copy test messages or real phone numbers into release evidence.

### Scope and recovery

- The app polls every four seconds while active. It stores a protected local receipt before requesting final authorization. It retries the receipt after a connection loss. It never repeats a carrier call for an uncertain attempt.
- The server binds a one-use claim to the device and job. It checks access, phone number and contact restrictions again at confirmation. A successful submission is not proof of recipient delivery.
- Only eligible SMS replies from the configured peer on the selected SIM sync to the CRM. The reply window is seven days. The server requires a confirmed send. It checks the original attempt time so a delayed acknowledgement can still cover a fast reply. The local and server filters for verification codes are heuristic. Use dedicated test lines. Other senders, unapproved formats and locally composed texts stay on the phone.
- The server now treats a device-reported failure as final on Android and interactive iOS too. Android can report failure after losing an acknowledgement. Review uncertain delivery before composing another text. Jobs that have not reached a device can still recover.
- APNs, background remote dispatch, iMessage, full MMS/RCS presentation and store distribution are outside this pilot. The inbox has partial MMS/RCS previews. It cannot open attachments. Do not switch a personal phone to this pilot.

### What changed in iOS 26

- [TelephonyMessagingKit](https://developer.apple.com/documentation/telephonymessagingkit) gives the selected carrier app direct SMS, MMS and RCS APIs on iPhone. The user must have an EU-registered Apple Account and be in the EU with the phone. Apple allows development testing elsewhere with its provisioning profile. A development install cannot prove production eligibility.
- Add the [Default Carrier Messaging App entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.carrier-messaging-app) in Xcode. The owner must select SIMRelay for carrier messages in Settings. The [instant messaging default](https://developer.apple.com/documentation/messages/preparing-your-app-to-be-the-default-messaging-app) alone does not grant this access.
- [Apple routes all new carrier messages to the selected app](https://developer.apple.com/documentation/telephonymessagingkit/creating-a-carrier-messaging-app). The app can receive background launch time for incoming messages. Queued messages can expire. Plan for every active line, including personal lines. Exclude iMessage and old Apple Messages history. WhatsApp routing uses a separate permission.
- [Apple's developer agreement, TelephonyMessagingKit APIs, section H](https://developer.apple.com/support/downloads/terms/apple-developer-program/Apple-Developer-Program-License-Agreement-English.pdf#page=36) requires user-initiated sending and a way to read received messages. Protect messages and metadata in transit and at rest. Exclude unsolicited sends, bulk campaigns and autonomous replies. Confirm the proposed CRM initiation and shared access model with Apple before relying on it for distribution.
- A CRM job arrives over the internet. It does not trigger Apple's incoming SMS wake-up. [Background pushes](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app) may arrive late or disappear. Apple advises at most two or three per hour. Do not promise continuous service on a locked iPhone.

## Verification and release gates

The branch replaces the unmapped nested Git reference with the actual Xcode project and Swift files. It retains the existing changes from the original nested checkout. Leave that checkout intact during integration.

- [Simulator pairing screen](2027-01-01-simrelay/iphone-pairing.png) on iPhone 17, iOS 26.1. A direct Swift compiler build launched on a clean simulator. The same source linked for arm64 iPhone with the iOS 26.2 SDK and iOS 17 deployment target. TelephonyMessagingKit is weak-linked.
- [Swift checks](../SIMRelay/simrelay-ios/SIMRelay/SIMRelay/Tests/run.sh) verify receipt recovery, duplicate rejection, STOP ordering, reply filtering, corrupt storage, Swift type-checking and project files.
- 103 focused Node tests passed. [Gateway verification](../scripts/test-sms-relay-gateway.sh) and [inbound verification](../lib/sms-relay/carrier-inbound.postgres.ts) passed seven more tests with disposable PostgreSQL. The [CRM round trip](../lib/sms-relay/gateway.postgres.ts) uses actual database writes and gateway handlers. It substitutes queue transport, realtime publication and the phone. It includes a fast reply before acknowledgement, duplicate result upload, stale failure and a STOP reply.
- Xcode 26.3 completed component setup. The SIMRelay target built for iOS Simulator and validated an unsigned arm64 iPhone build with the iOS 26.2 SDK. Scheme selection still reported that the iOS 26.2 platform was unavailable. The target builds used `-target SIMRelay` with `-sdk iphonesimulator` or `-sdk iphoneos`.
- An iPhone 17 Pro Max simulator on iOS 26.1 launched the app in Approval mode. An empty code disabled pairing. The app retained Approval mode after restart. Check the [dark appearance with larger text](2027-01-01-simrelay/iphone-17-pro-max-dark.png).
- A separate Xcode-signed simulator test app used the same Swift services with synthetic credentials. It blocked submission without a SIM, protected an existing pairing, stored and cleared Keychain data and required manual start after carrier pairing. The unsigned test harness could not write to the Keychain.
- On 1 January 2027, signing in again restored the Personal Team. Xcode rejected the Default Carrier Messaging App capability on this team. It signed `SIMRelayApproval` instead. The profile includes the iPhone, matches the signing certificate and expires on 8 January 2027. The installed app list confirmed version 1.0, build 1, on an iPhone 17 Pro Max with iOS 27.3. iOS initially blocked launch. A subsequent launch succeeded. A forced restart created a new process that remained running. The check did not pair the device with Estio or send SMS.
- Both iPhone targets compiled. Only the full target linked TelephonyMessagingKit. The [approval tests](../SIMRelay/simrelay-ios/SIMRelay/SIMRelay/Tests/ApprovalOnlyTests.swift) check interactive pairing over simulated HTTP. They also verify rejection of mismatched grants, carrier pairing and direct SMS submission.
- Complete carrier provisioning, live SIM delivery, incoming cold-launch behavior, lock and restart tests, production storage review and Apple's distribution review before broader use. Verify that local history remains accessible after revocation. TestFlight and public distribution have not started.

## Approval build for a Personal Team

Use the `SIMRelayApproval` scheme with a [Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account) for local interactive testing. This target uses `co.estio.simrelay.approval`. It keeps its own app storage and credentials. It has no carrier entitlement, incoming message sync or automatic SMS submission. Messages stays the default. Select the full `SIMRelay` target only with a team that can provision the carrier entitlement.

In **Xcode → Settings → Apple Accounts**, verify the team. A saved account can appear even when Apple rejects the session. Refresh the session if Xcode reports a rejected login. On the iPhone, check **Settings → General → VPN & Device Management** if iOS blocks launch. Verify the developer account and app before trusting them. Rebuild and install with the same bundle ID and team when the development profile expires.

The approval app calls the gateway confirmation endpoint before it opens Messages. Use a server revision with the matching confirmation and unpair routes. A successful install alone does not test the live Estio connection.

## Interactive mode with SMS only

The iOS project is at `SIMRelay/simrelay-ios/SIMRelay/SIMRelay/SIMRelay.xcodeproj`.

The implemented flow is:

1. In Estio, open **Connected Devices**, choose **Pair Device**, select **iPhone**, and generate a code.
2. In the iPhone app, choose **Approval** and enter the code from the test Location.
3. The app calls `POST /api/sms-relay/gateway/pair` with `platform: ios` and `capabilities: [interactive_sms]`.
4. Estio returns the device token once. The app stores it in the iOS Keychain.
5. The app loads jobs from `GET /api/sms-relay/gateway/jobs` while open.
6. Tapping **Review in Messages** rechecks the job and opens Apple's composer. The result is reported to `POST /api/sms-relay/gateway/job-result` as `sent`, `cancelled`, or `failed`.

An approval-mode code grants only `interactive_sms`. This mode uses the system composer and cannot sync incoming SMS.

## Apple setup for distribution

1. Use full Xcode with an iOS 26 or newer SDK. Check the SDK required for App Store submission before uploading.
2. Enroll the company, not a contractor's personal account, in the Apple Developer Program. Organization enrollment needs a legal entity, D-U-N-S number, authority to bind the organization, work-domain email, public company website, and two-factor authentication. Check the current membership fee at <https://developer.apple.com/help/account/membership/program-enrollment/>
3. In **Certificates, Identifiers & Profiles**, register an explicit App ID for `co.estio.simrelay` under the company's team.
4. In App Store Connect, create the app record with the same bundle ID, a unique SKU, primary language, and the final display name.
5. In Xcode, open the project, select the app target, open **Signing & Capabilities**, choose the company team, and keep automatic signing enabled. Change the hard-coded team if `5RYB6BGMY6` is not the production account.
6. Use a physical iPhone with an active SIM/eSIM for SMS testing. The simulator can test pairing and screens but cannot send cellular SMS.

Apple's enrollment requirements: <https://developer.apple.com/help/account/membership/program-enrollment/>. Apple's Xcode distribution overview: <https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases>.

## Interactive mode device test

1. Connect the iPhone to the Mac, unlock it, trust the Mac, and enable Developer Mode if iOS asks.
2. Select the **SIMRelayApproval** scheme. Choose the physical iPhone as the Xcode run destination and press **Run**.
3. In Estio Connected Devices, create an iPhone pairing code.
4. Pair in the app and confirm the device card changes to **iPhone** with only interactive SMS capability.
5. Queue a test SMS in Estio, refresh the iPhone app, tap **Review in Messages**, approve it in Apple's composer, and verify Estio changes the message from pending to sent.
6. Test cancellation, airplane mode, an expired pairing code, an unpaired token, a phone without SMS service, and multipart/non-ASCII text.
7. Confirm that approval mode cannot upload carrier replies or send unattended.

## Recommended release path

Validate the signed carrier entitlement and EU eligibility again for each distribution channel. Distribution alone grants no SMS permissions.

Use this progression:

1. **Development install** for the first physical device.
2. **TestFlight** for beta testers. It supports up to 100 internal and 10,000 external testers, but every build expires after 90 days. External beta testing may require review: <https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/>.
3. **Unlisted App Store distribution** for production if the app is only for Estio customers or partners. It is installed through a private direct App Store link, works on managed and unmanaged devices, receives ordinary App Store updates, and is not searchable. It still requires full App Review: <https://developer.apple.com/support/unlisted-app-distribution/>.

If access must be restricted to named client companies, use a **Custom App** through Apple Business Manager instead. The developer selects specific organization IDs; those organizations distribute the app through MDM or redemption codes: <https://developer.apple.com/support/volume-purchase-and-custom-apps/>.

## App Store submission checklist

Before the first submission:

- Finalize app name, subtitle, description, category, age rating, support URL, marketing URL if used, privacy-policy URL, screenshots for required iPhone sizes, and the app icon.
- Complete App Privacy answers from the actual data flow: device label, phone number entered in Estio, device identifier/token, message recipient/body fetched for sending, diagnostics, and account/location association. Do not guess these answers.
- Give App Review a working demo account/location, an active pairing code or repeatable pairing instructions, and a video if the reviewer cannot access the CRM setup.
- Describe each enabled mode in Review Notes. Demonstrate carrier selection, user initiation, inbox access, sync consent, revocation and the interactive fallback.
- Archive with **Any iOS Device (arm64)**, choose **Distribute App → App Store Connect → Upload**, and wait for processing. Apple supports uploads from Xcode, Transporter, or its API: <https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds>.
- Select the processed build, complete compliance questions, add it for review, and submit: <https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app>.
- Once approved, request unlisted distribution if that is the chosen production channel.

## Updating users over time

For App Store, unlisted, and Custom App distribution:

1. Increment `MARKETING_VERSION` for a customer release and always increment `CURRENT_PROJECT_VERSION` for each upload.
2. Build, test pairing and send/cancel again, archive, and upload to the same App Store Connect app record.
3. Create the new version, attach the new build and release notes, then submit it for review. Apple documents the version workflow here: <https://developer.apple.com/help/app-store-connect/update-your-app/create-a-new-version>.
4. After approval, release manually, automatically, or in phases. Users receive it through normal App Store update behavior.
5. Keep the server API backward compatible with at least the currently released version. Add a server-provided minimum-supported-version policy before making a breaking API change.

For TestFlight, upload a replacement before the current 90-day build expires. TestFlight is not a permanent production update channel.

## Why a manually downloadable IPA is not the default

Outside the EU, iOS does not support unrestricted website download of an IPA for ordinary customers.

- **Ad Hoc** requires registering each device UDID and is limited to 100 iPhones per membership year. It is intended for limited testing/internal use, and updates require rebuilding/reinstalling with a valid profile: <https://developer.apple.com/help/account/devices/devices-overview>.
- **Enterprise** distribution is only for proprietary apps used internally by employees. Apple says the organization generally needs 100 or more employees and must show that App Store, Custom Apps, Ad Hoc, and TestFlight do not fit: <https://developer.apple.com/programs/enterprise/>.
- **EU Web Distribution** is not a practical starting route. It is limited to eligible EU users and authorized developers, requires notarization and a registered website domain, and Apple's current terms require two continuous years in good standing plus an app with more than one million first annual installs in the EU: <https://developer.apple.com/support/dma-and-apps-in-the-eu>.

For this app, the best production answer is an **unlisted App Store app**. It provides the private-link experience the product wants without fragile provisioning, and Apple handles installation and updates.
