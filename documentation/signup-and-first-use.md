# Estio and Substo · From first visit to first useful action

Proposal for the private beta, 1 January 2027. No release or policy change.

**Keep approval required on both apps.** Promote the websites once an approved owner can enter the right business, save work and return to it. A successful sign-in alone does not establish this.

> **Scope update, 1 January 2027.** The owner added phase 6. The commercial deferrals below describe the original review. See the [implementation and verification record](2027-01-01-signup/verification.md) for the sandbox, release gates and open decisions. Approval stays on.

## What we have

Both apps already have Webbuilder pages and app-owned sign-in and signup routes. They share owner review, email verification, invitations, access decisions, notification preferences and business onboarding. Keep these systems.

An Account belongs to one app. A Location owns CRM and Studio data. Substo calls a Location a Brand. An authorized membership connects the two. See [product architecture](how-the-app-works.md), [business onboarding](onboarding.md) and [UI principles](ui-design-principles.md).

On 1 January, both public homepages linked to sign-in. Neither linked directly to `/sign-up`. Both signup pages returned “Request early access”. [Estio](https://estio.co/) also used agency and property newsletter copy in its footer. [Substo](https://substo.com/) led with Studio. Its `/support`, `/privacy-policy` and `/terms-of-service` returned 404. The corresponding Estio paths returned 200. Check page content and contact details before promotion.

## 1. Make approval lead to a usable business

Treat three facts separately in the owner view. Show the access decision, whether the right business opens and whether the customer saved useful work. Keep the existing access statuses.

| Arrival | Expected outcome |
| --- | --- |
| New Estio owner | Approve a new agency. On verified entry, create one Location and its administrator membership. Never assign platform administrator rights. |
| New Substo owner | Reuse automatic Brand creation. Offer an editable business name. A generated name such as “Ada’s brand” is a suggestion. |
| Invited teammate | Show the inviting business and role. Join only the authorized business. Skip owner setup and personal business creation. |
| Applicant later invited by a team | Show the conflict in owner review. Approve joining the named team in one decision. Recheck the invitation and role at acceptance. |
| Existing member | Open the requested authorized destination. Ask for a business only when the choice is ambiguous. |
| Removed member or suspended account | Preserve the restriction. Offer support. Never create a replacement business to resolve missing membership. |
| Visitor on a customer's website | Keep the contact or lead journey separate. No product account, team role or business follows from that visit. |

Record whether an approval is for a new owner or a specific team invitation. Use verified same-app identity and current server records. Never infer ownership from a matching email domain, a missing role or an invitation label alone. Preserve restrictions across retries, mode changes and old links. Keep existing accounts intact.

At first authorized entry, make account linking, business creation and membership safe to retry. Check access again before showing business data. Handle delayed webhooks, repeated callbacks and simultaneous tabs. If setup fails, show “We couldn’t finish setting up your account” with **Retry** and **Get help**. Alert the owner once. Suppress misleading success mail until the business opens. Review existing active accounts without memberships individually before any repair.

## 2. Make the request easy to finish and recover

1. **Request early access.** Ask for name and email. Offer one optional question, “What would you like to do first?” Use app-specific choices and “Other”. Collect business details later. Preserve a safe referral source when available. Keep newsletter consent separate.
2. **Verify email.** Show the destination, one paste-friendly code field, **Change email** and **Resend code**. Match the current one-minute resend delay and 15-minute expiry. Keep entered details on recoverable errors. Handle a delayed email and an older code.
3. **Pending review.** Confirm on screen and by email. Suggested copy — “We received your request. We’ll email you when we’ve reviewed it. You don’t need to apply again.” Give a review estimate only when the team can meet it.
4. **Check request.** Provide a secondary link from the signup page and receipt. Require proof of the same email in the same app. Show no account details before verification. A check must never submit a reply, reopen a request or send an invitation.
5. **Reply to a question.** Show the current question after verification. Ask only for the answer. Preserve the original application. Save the reply once and return to pending review. Explain when the owner has already decided.
6. **Accept access.** Send a Clerk invitation to a new identity. Send an app sign-in link to an existing identity. Handle wrong accounts, lost emails, expired invitations and cancellations. Offer another invitation only after rechecking current permission.

Keep application actions outside the builder. Reserve the exact status and reply paths in both routing policies. Test them against Clerk catch-all paths, website redirects and direct links. Email links may open a screen. They must never approve access or change a decision on page load.

Keep Clerk for authentication and invitations. Keep Amazon SES for application messages and owner alerts. Show the app, the next action and one support route in every actionable email. Separate provider acceptance from confirmed delivery. Surface failed attempts for the affected request. Stop obsolete messages after a newer decision.

## 3. Publish one Webbuilder layout with two stories

Use the platform website for each app. Keep the layout consistent. Use different headlines, real screenshots with fictional data, and a different first task.

| Page section | Estio | Substo |
| --- | --- | --- |
| Hero | **From property enquiry to viewing, keep every follow-up in one place.** | **Turn a rough idea into a script your team can use.** |
| Supporting copy | Keep enquiries, conversations, listings and viewing details together for your agency. | Keep research, ideas, scripts and brand notes together. Use CRM to follow up with customers. |
| Example | A buyer asks about a property. Open the contact, review the listing and schedule the next call. | A creator saves a reference, writes an outline and returns to the draft with their team. |
| Product preview | Show the actual enquiry, property and task screens. Introduce Studio through a listing story. | Show the actual Library and draft screens. Introduce CRM through a customer enquiry. |
| First useful action | Save a contact and a dated follow-up. | Save an original idea or draft in Studio. |

**Page order** — header, headline and primary action, three-step example, product preview, private beta details, FAQ, repeat action, footer. Keep the example on the homepage initially. Use **See how it works** as an anchor. Keep **Sign in** visible. Avoid sending new visitors to a protected dashboard.

**Beta details** — explain who can apply, manual review, invitation expiry, current limits, support and costs. Identify which features need a connected account, AI subscription, Mac or phone. Publish only verified capabilities. Avoid a trial length, prices or response guarantees until decided.

**Minimum pages** — Home, Support, Privacy and Terms. Link the last three from signup and the footer. Use a monitored contact route. Remove template agency contacts, property search and newsletter prompts from software marketing unless intentionally configured. Add dedicated product pages after the core flow works. Keep app paths such as `/studio` reserved.

**One shared access button** — read the registration setting for the current host. Use **Request early access** in approval mode and **Create account** in open mode. Explain invitation-only access or paused registration when applicable. Retain sign-in for existing members. Do not cache personalized links in public pages. The app always rechecks eligibility.

## 4. Help the customer finish something

Reuse the current business profile and onboarding. Let a new owner confirm the business name and suggested time zone together. Reuse an earlier goal when available. Provide **Continue without AI** and **Set up with AI**. Connect tools only when a selected task needs them. Save progress across devices. Keep optional setup available in Settings.

Open the relevant creation screen with a focused empty state. Offer a fictional example without writing sample data into a real business. Show the saved result, then offer the next action. Never send a message, publish content or run paid research automatically. Skip the owner flow for teammates. Verify that returning users can reopen the saved item.

## 5. Show the owner what needs attention

Extend **Platform → Access requests**. Keep the existing settings and notification pages. Show a short list of verified requests, replies, failed invitations and incomplete business setup. Put the appropriate action beside each row. Keep confirmation for consequential access or role changes. Keep private notes private.

Use current email preferences. Prioritize new verified requests, replies and actionable failures. Offer a daily summary for routine milestones. Link directly to the affected review. Distinguish application, approved invitation, first business access and first saved result. Show counts by app and separate new owners from teammates. Use aggregate reporting without raw email addresses, codes, customer content or invitation tokens.

Measure the share of approved new owners who save their first result within seven days of approval. Count each owner once per app. Use only cohorts with seven days of observation. Also inspect verification drop-off, review time, unclaimed invitations and accounts without business access. No new analytics dashboard is needed for the beta.

## Release checks and decisions

- **Before promotion** — exercise a new owner and a teammate in each app. Verify the real email, owner decision, accepted invitation, exact business and role, first saved item, sign-out and return. Use controlled accounts. Check phone layout, keyboard focus, code paste, recovery links and support.
- **Before open signup** — check pending applicants who later receive team invitations, expired or revoked invitations, stale approvals, suspended sessions, duplicate callbacks, missing roles, same email in both apps and public customer leads. Recheck Clerk registration settings separately. Test mail failures and retries without duplicate business creation or outdated messages.
- **Defer** — automated approvals, domain-based joining, billing, referral rewards, drip campaigns and a second onboarding system. Decide beta pricing, review commitments and applicant data retention before publishing specific promises.

## Basis for the plan

Reviewed release `a37ba5c8a`. The app records activation in `lib/access/store.ts` before resolving Location membership. Compare `app/api/webhooks/clerk/route.ts`, `app/(main)/admin/layout.tsx` and `lib/locations/location-service.ts`. Synthetic checks confirmed admission and missing membership can coexist. This does not establish a production failure for any specific user.

The independent review moved Estio provisioning and team conflicts ahead of promotion. It also separated status checks from submissions and retained existing onboarding and owner reporting. DearBuild supplied partial history from “Approve New Account Creation”, position 466, and notification routing from “DearBuild · Account notification routing check”, position 5. The release code was the primary evidence.

The [GOV.UK question pattern](https://design-system.service.gov.uk/patterns/question-pages/) supports asking only for needed information once. [W3C guidance](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html) supports pasting verification codes. [Clerk invitations](https://clerk.com/docs/guides/users/inviting) explain invitation handling. [Linear](https://linear.app/docs/invite-members) and [Notion](https://www.notion.com/help/intro-to-workspaces) illustrate the difference between joining an existing team and creating a workspace.
