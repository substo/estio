# Registration and access review

Use **Estio → Platform overview → Access requests** at `/platform/access`. Only a signed-in Estio platform administrator outside impersonation can review either app. The pending count covers both. Filter by application and status. Expand a record to review the supplied details, event history and decisions. Email links only select the review screen. Confirm the action in the dashboard. Private notes stay in the dashboard.

Each app starts in **Approval required**. The first request needs a one-use email code. Codes expire in 15 minutes. A request does not allocate a Location. Approval sends a seven-day Clerk invitation or a sign-in email for an existing Clerk identity. The first authorized visit binds the verified primary email to one Clerk ID in one app. The existing onboarding flow then runs. Delivery can lag behind a decision. Review the delivery warning if an email is missing.

- **Open** admits new verified identities. Previous individual decisions remain in effect.
- **Approval required** accepts requests and authorized team invitations.
- **Invitation only** accepts owner and team invitations.
- **Closed** pauses new admissions, including outstanding invitations. Existing active accounts keep access.
- Suspension and revocation immediately deny new application requests and queue Clerk session revocation. Restore explicitly. Neither action deletes business data. Separate machine credentials and already running jobs retain their existing lifecycle.
- The migration preserves business users with a Clerk ID. Check existing accounts individually. Review any duplicate addresses after trimming and lowercasing within a realm before migration. The unique constraint stops migration on a collision.

## Business access and recovery

Approve one new business or one current team invitation. Check the named business and role before confirmation. A changed invitation requires a fresh decision. Reserve bulk approval for new owners. An invitation from before the grant migration needs manual review if the app cannot determine its authority.

First entry checks the same app and verified primary email. One transaction links the account, creates or joins the business and records the role. A missing membership on an existing account requires individual review. After the first authorized visit the app can send the ready message. Delivery status records provider acceptance. It cannot confirm inbox delivery.

Use `/sign-up/status` to check a request and `/sign-up/reply` to answer a question. Each step requires its own email code. A resend needs an explicit action and a current grant. A page visit cannot approve, answer or resend. Keep private notes in Platform.

The [verification record](2027-01-01-signup/verification.md) describes the new migrations, reporting windows, private drafts and disabled commercial controls.

## Release requirements

1. Configure `ACCESS_SES_REGION=eu-west-1` and `ACCESS_OWNER_EMAIL` for the designated Estio platform administrator. Use the dedicated server-only variables `ACCESS_SES_KEY_ID` and `ACCESS_SES_SECRET`. Give the app private AWS credentials limited to `ses:SendEmail` from `notifications@estio.co` and `notifications@substo.com`. Each app uses its own sender for applicant and owner emails. Keep both Clerk applications configured for new-user invitations. The owner address must match an Estio platform administrator.
2. Apply the migration through the canonical release workflow. The Node middleware needs the application database. Check both first-party host lists. Keep tenant contact registration separate.
3. Install the minute schedule with `bash scripts/install-cron.sh --access-mail-only` on the server. It uses the serving symlink and the existing cron credential. The queue retries failed work after five minutes. Daily selections become eligible at the next database midnight. Large summaries can arrive in batches. SES does not provide an idempotency key for this operation. An ambiguous delivery timeout can cause a repeat email.
4. Verify one applicant per app with controlled mailboxes. Check request, waitlist, follow-up, approval, activation, suspension, session revocation and restoration. Check a tenant lead and team invitation separately. Confirm the public builder links point to `/sign-up`.
5. The app gate controls product access. Clerk can still create an identity through hosted authentication. Restrict registration in Clerk separately if identity creation itself must stop. Assess the shared Estio tenant lead flow before changing that instance. Check Clerk compatibility again before switching to Open.
6. Reverting the application removes enforcement. Keep the data and queue intact. Pause the schedule if reverting to a version without the endpoint.

## Local verification

Run `bash scripts/test-access-beta.sh` with PostgreSQL tools available. The script starts a disposable Unix-socket cluster. The tests simulate Clerk profiles, mail transport and server action context. They exercise the real migration and database queries. Set `ACCESS_TEST_BROWSER=1` for the optional offline Chrome checks at 320, 390 and 1440 pixels.

Run `bash scripts/test-user-auth-realm-db.sh --current` with PostgreSQL 17 tools on the path. This creates a separate disposable cluster. It checks active membership, first-use persistence in CRM and Studio, private page redirects and invitations. No Clerk keys are needed. Real Clerk tickets, mail delivery, session termination and production deployment require separate verification. See the [provider checks](2027-01-01-signup/verification.md#browser-and-provider-follow-up) before choosing a test environment.
