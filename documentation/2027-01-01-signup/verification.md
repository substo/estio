# Signup and first use · 1 January 2027

**Public content updated. Application changes remain on the task branch.** Keep both editions in approval mode. No code deployment, production repair, external mail or charge occurred. See the [public verification record](public-websites.md).

The [reviewed proposal](../signup-and-first-use.md) used release `a37ba5c8a`. The owner subsequently included phase 6 in the implementation. Keep the commercial features isolated. No one authorized a live offer or automatic admission.

## Results by app

| Phase | Estio | Substo | Evidence and limits |
| --- | --- | --- | --- |
| 1. Access | Owner receives one agency Location and ADMIN membership. | Owner receives one Brand and ADMIN membership. | Disposable PostgreSQL. Repeated entry, role changes, revocation, same email in both apps, missing membership and team conflicts. No real Clerk acceptance. |
| 2. Signup | Entered the wrong code, corrected it and checked pending status. | Submitted a verified application and checked pending status. | Browser fixture with captured mail. Confirmed both approvals and rechecked invited status. Reply, expiry, retry and suppression used integration tests. |
| 3. Websites | Public home, new agency example and separate early access notices. | Public home, video example, access help and two short notices. | Checked ten public pages at 390 and 1440 CSS pixels. Both sites opened their own application and sign-in forms. |
| 4. Onboarding | Confirmed name and time zone, saved a contact and reopened its dated next action. | Confirmed the Brand and saved and reopened a Studio idea. | Actual forms and save actions with local PostgreSQL and synthetic sessions. Both invited members skipped owner setup. Script drafts have component coverage. |
| 5. Owner review | Confirmed the agency application and reopened the invited row. | Confirmed the Brand application and reopened the invited row. | Isolated dashboard and real review actions. Reporting tests separate the editions, owners and teammates. No live access decision. |
| 6. Commercial | Disabled plan, trial, renewal, referral and journey tests. | Separate plan, trial, renewal, referral and journey tests. | PostgreSQL simulation only. Cross-app checks, duplicate commands, declined renewal, cancellation, consent, unsubscribe and automatic approval controls. |

### Initial private drafts before publication

This section records the earlier review. The [publication record](public-websites.md) supersedes its page status and live settings.

Confirmed each platform business in the Platform directory and checked the permanent domain before editing. Used a new unpublished Webbuilder page for each item. The existing editor offered AI or raw structure. Used the raw editor for empty section structure, then filled text and links in Visual and used Save Page. Existing pages stayed intact.

| Business | Home draft | Other drafts | Public checks |
| --- | --- | --- | --- |
| Estio | `agency-first-look` · From property enquiry to viewing, keep every follow-up in one place. | `beta-support`, `beta-privacy`, `beta-terms` | Support, privacy and terms loaded. Confirm the contact and policy wording. |
| Substo | `studio-first-look` · Turn a rough idea into a script your team can use. | `beta-support`, `beta-privacy`, `beta-terms` | All three public destinations returned 404. The branch supplies access help and unavailable-document notices until approved pages exist. |

The live Webbuilder had the old controls. The drafts use illustrative walkthroughs and direct signup links. The six new product sections, registration controls and private brand editor exist only in this branch. Before publication, use the product header and footer, replace fixed actions with the mode-aware action and capture genuine product images with fictional records. The [copy and image brief](website-copy.md) includes alternatives. Legal drafts require review.

One Substo save returned to Studio. Reopening Pages and the individual previews confirmed persistence. A subsequent direct mobile preview stayed open. The two database journeys confirmed that creating and updating an unpublished page returned the Pages redirect. Substo classified that destination as CRM. The full deployed browser redirect still needs a recheck.

Visited Business profile, Website menus and Website appearance on both platforms. Left live settings unchanged. In a disposable database, used the actual private draft editor to enter the following values. Saved, reloaded and previewed both profiles with their own logos. The fixture has been removed. Reapply these values through Business profile → Private draft in a controlled environment after integration.

| Field | Estio | Substo |
| --- | --- | --- |
| Tagline | From enquiry to viewing | From idea to script |
| Description | Estio brings property enquiries, listings and viewing details together. Keep the buyer’s next call on their contact record. | Substo helps creators and teams turn references into ideas and scripts. Keep research, drafts and customer conversations together. |
| Voice | Use the everyday language of an agency. Show the buyer’s question and the next step. | Use short, direct sentences. Give the creator one practical example they can try. |
| Primary, secondary, accent | `#123F36`, `#EAF5F0`, `#116553` | `#242349`, `#F3F4FC`, `#554AC5` |
| Brand imagery | Existing light-mode Estio wordmark and green favicon | Existing Substo mark |

Navigation used How it works and Sign in. The footer linked to Get help, Check a request, Privacy and Terms. Check that the enabled walkthrough supplies the matching anchor. Private brand drafts use a version check and require a direct administrator on the selected business. They do not update a public site.

## Verification method

- The T3 browser checked the public signup forms, native required fields, keyboard focus, previews, FAQ disclosure and signup links. No application went to a real mailbox.
- For separate local checks, mounted the signup form, private draft editor and review page with their actual handlers, a disposable PostgreSQL instance and synthetic session identities. Captured provider mail locally. Entered application and profile content through visible controls. The reviewer used the actual confirmation dialog. Escape returned focus to Approve. Enter in the direct invitation field did not submit. Approval persisted after reload. Both verified status screens showed an invitation.
- A separate onboarding test also launched an existing synthetic Chrome check twice. It blocked network requests and closed its browser. The browser acceptance results above come from T3.
- The independent review stopped after reproducing two issues. A stale resend restored an earlier role. The worker also dropped team review alerts. New invitation revisions and a dedicated alert check address these cases. A further regression test reproduced premature applicant success mail. It now queues once on the first authorized business visit and rechecks the exact membership at delivery.
- A status check consumes a purpose-specific code. Only an explicit reply or resend consumes the corresponding decision-bound proof. Clerk handles invitations and authentication. SES handles application messages and owner alerts. Provider acceptance does not prove inbox delivery.
- The 30-day verification report counts accepted and consumed application codes by UTC issue day. Resends can increase the denominator. The seven-day activation measure excludes immature approvals. A result means a dated contact follow-up or a newly saved Studio piece. Week-two return requires 14 days of observation from first business access. Reporting excludes unstamped legacy approvals. Client visibility and best-effort writes can undercount visits.

### Browser and provider follow-up

The T3 browser repeated both application and review flows in the same disposable database as onboarding. Test email stayed in memory. The fixture supplied synthetic Clerk sessions for the approved owner and the invited member. It used the real access check, onboarding screen and command handler, first-use forms, team forms, server actions and storage. A small fixture page displayed the saved fields and role returned by the readers. The complete production shell, cookies and real Clerk tickets were outside this check.

- Estio rejected an invalid time zone. The corrected business name and time zone survived Save for later and reload. Continue without AI opened the contact form. The contact, next action and date persisted. A member joined exactly that agency and had no owner setup after refresh.
- Substo opened the manual idea form. The title, summary and first revision persisted. The first team attempt failed because the team service constructed a Clerk client before it knew whether it needed a lookup. It now resolves Clerk only for identity checks. The retry queued the invitation. The member joined the same Brand and skipped owner setup on return.
- The database tests disconnect before reloading. They check the assigned contact, manual matching preference, Studio record, current role, one business, one owner result, and a Substo revoke and reissue. The tests also check that the new-contact action no longer prints the submitted name and next action.

The Clerk dashboard showed the following settings for the apps attached to the two primary domains. No production configuration changed.

| Check | Estio | Substo |
| --- | --- | --- |
| Production identity sign-up | Open | Open |
| Production Organizations | Disabled | Disabled |
| Production primary domain and Clerk email records | Verified, 3 of 3 email records | Verified, 3 of 3 email records |
| Production invitation preview | Clerk delivery enabled, app name, expiration and Accept invitation | Clerk delivery enabled, app name, expiration and Accept invitation |
| Development | Test mode on. An email event webhook targets the live Estio domain. No test user created. | Test mode on, no webhook endpoints. Hosted email verification passed. Clerk required an Organization after sign-in. Signed out and removed the temporary test identity. |

Both production Clerk configurations permit identity creation. Approval for business access remains an independent app decision. The production Estio legacy Clerk mail webhook showed Disabled. Both invitation previews lacked a visible support link. After verifying each public help destination, include that app's support URL in the Clerk template. Do not send a second invitation through SES. Clerk's [reserved test addresses](https://clerk.com/docs/guides/development/testing/test-emails-and-phones) suppress email, so they cannot prove invitation delivery or ticket acceptance. Use isolated Clerk instances with production-equivalent membership settings and captured mail for that check. Keep production webhooks out of the test path.

### Test outcomes

- 269 focused checks passed. These include the CRM notes test and the public registration regression check. The isolated CRM runtime needed the current model budget constant. No provider or prompt changed.
- All six database runs passed. The 42 checks cover six access tests, recovery, reporting and launch, the private brand draft, 12 billing checks, 19 current-schema checks and two first-use journeys. This count excludes the empty file wrapper from the private draft selector.
- The current-schema checks built the Prisma tables and realm triggers, then applied the SQL access migrations. They reproduced a stale administrator restoring their own role after demotion. Serializing changes on the Brand and checking the current role in the transaction fixed it. The tests now cover concurrent demotions, membership removal, first entry and website reads. This is separate from the historical migration rehearsal.
- Both browser fixture bundles compiled with the server actions isolated. No Playwright browser was used for this final bundle check.
- A database test kept the resolved administrator session and membership, then suspended the account before saving a private brand draft. The save initially succeeded. Both editions now check the active account and lock it with the membership during the save. The test confirmed that suspension blocks reads and writes and preserves the previous revision.
- After integration with release `99d684191`, the shared Next.js production build passed with `ESTIO_SKIP_WEBPACK_CACHE=1 npm run build`. It generated 113 static pages and included the dynamic signup, help, reporting, launch and billing routes. It used synthetic public test configuration and no live secrets. Build warnings included Browserslist data, the protobuf dependency and missing viewing-session secrets in the test environment. Never deploy this local artifact. Use the canonical build with the approved environment.
- Next.js skips TypeScript validation in this project. The full `npm run typecheck` exhausted the default heap and a 4608 MiB heap. I stopped the 6912 MiB retry after nearly 13 minutes of sustained memory pressure. A full project typecheck remains outstanding.
- A separate scoped check used native TypeScript `7.0.0-dev.20260707.2`, the project configuration, all 130 changed TypeScript files, 27 generated Next.js route files and two local declaration files. It disabled incremental output and used the repository compiler’s default side-effect import behavior. An earlier run caught a stale email flag in Team settings. The calendar now follows the GHL integration and Location connection.
- The final scoped check reported no errors in the changed files or generated route files. It exited with 21 errors across 12 unchanged files in AI, CRM imports, conversations, viewings, GHL and WhatsApp. These diagnostics matched the previous run. This was a dependency check with a different compiler. It does not establish a clean baseline or replace the full project check.

### Reproduce isolated checks

Run the following from the task checkout. The unit runner uses a non-listening local database address. The integration runners create temporary PostgreSQL instances. They must never target a shared database.

```bash
DATABASE_URL=postgresql://localhost:1/signup_fixture NODE_ENV=test node_modules/.bin/tsx --test --test-concurrency=1 \
  lib/auth/{settings-middleware,dearbuild-product-routing,signup-routing,host-routing-policy,estio-public-site-policy,substo-crm-isolation,clerk-business-webhook,realm-identity-contract,realm-user-link,active-location-contract}.test.ts \
  lib/access/*.test.ts lib/website/product-sections.test.tsx lib/website/knowledge-publication.test.tsx \
  lib/website/action-authority.test.ts 'app/(main)/admin/conversations/edition-boundaries.test.ts' 'app/(main)/settings/_components/sections.test.ts' \
  lib/onboarding/*.test.ts components/onboarding/*.test.ts lib/auth/active-location-policy.test.ts lib/locations/{location-policy,tenant-bound-actions}.test.ts lib/team/*.test.ts 'app/(main)/settings/team/'*.test.ts
bash scripts/test-access-beta.sh
ACCESS_RECOVERY_TEST=1 bash scripts/test-access-beta.sh
ACCESS_LAUNCH_TEST=1 bash scripts/test-access-beta.sh
bash scripts/test-access-beta.sh --test-name-pattern="private brand draft" lib/website/brand-draft.integration.tsx
bash lib/commercial/test-billing.sh
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH bash scripts/test-user-auth-realm-db.sh --current
```

## Decisions and release gates

1. Keep the existing registration policy. Review old unstamped invitations individually. Never create a replacement business for a removed member. Apply all five January access migrations in order through the [canonical workflow](../release-workflow.md). Run the [provider checks](../platform-access-requests.md).
2. On two isolated first-party hosts, confirm the platform Location or Brand. Use controlled Clerk identities and mailboxes for a new owner and teammate per app. Check the invitation template, exact business and role, first real save, sign-out, sign-in, reopen, cancellation and support. Never use a customer account for these checks.
3. Confirm a monitored support route, policy operator, retention, deletion process, approved privacy and terms text, public limits and any review commitment. Replace placeholder material before publication.
4. Choose the payment provider, currencies, prices, trial length, renewal and cancellation terms. The billing sandbox has no payment processor. Only a direct business administrator can use its simulated checkout. Plan changes never change admission.
5. Define reward eligibility, value and payout terms. Approve marketing consent text, cadence and sender before any campaign. The current controls qualify referrals and prepare welcome or next-step previews. They cannot pay rewards or send campaigns. Unsubscribe uses explicit submission and leaves account mail enabled. Automatic approvals require a non-production isolated sandbox and a per-app switch. Use only captured mail and disposable accounts there.

### Basis

The Estio Platform rule in DearBuild (`direct-rule-55e43d82-3ba9-4dae-bd3f-5c0729c5a438`, source `direct-original-55e43d82-3ba9-4dae-bd3f-5c0729c5a438`) limits review to the Estio platform administrator outside impersonation. Other history was partial. *Approve New Account Creation*, position 466, and *DearBuild · Account notification routing check*, position 5, informed the provider split. *Map Domains to Platform Workspaces*, position 77, informed the publishing checks. Neither edition supplied a confirmed commercial policy. Source and isolated tests remain the implementation evidence.

The design follows [GOV.UK question pages](https://design-system.service.gov.uk/patterns/question-pages/) for short forms and [W3C accessible authentication](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html) for code paste. The [WAI dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) informed focus checks. The [homepage guidance](https://www.nngroup.com/articles/homepage-design-principles/) informed the concrete examples and visible next actions. [Clerk](https://clerk.com/docs/guides/users/inviting), [Linear](https://linear.app/docs/invite-members) and [Notion](https://www.notion.com/help/intro-to-workspaces) informed the distinction between an invitation and a new business.
