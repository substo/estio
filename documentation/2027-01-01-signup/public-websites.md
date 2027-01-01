# Public website checks · 1 January 2027

The owner authorized public marketing pages. The application release remains separate. Both public signup forms still require review.

## What changed in Webbuilder

Confirmed each platform name and published website address in Website settings. Used the corresponding Homepage, Pages, Menus and Appearance editors. Used Webbuilder’s Raw tab to transfer the reviewed sections and edit their copy and links. On the serving version, **Apply Changes** submits the form. It can immediately update a live page. In the task branch this button only applies the editor changes. Verify the page address and publication checkbox before saving. Substo sometimes returns to Studio after saving. Reopen Pages to confirm the saved state.

| Site | Public result | Other content |
| --- | --- | --- |
| [Estio](https://estio.co/) | “Know which buyer to call next.” The example follows a buyer from a Friday enquiry to a Monday call. Updated the wordmark, tagline, summary, request link and footer links. | Retained [features](https://estio.co/marketing), [SIM Relay](https://estio.co/sim-relay), [support](https://estio.co/support), [privacy](https://estio.co/privacy-policy) and [terms](https://estio.co/terms-of-service). Added [early access privacy](https://estio.co/beta-privacy) and [early access terms](https://estio.co/beta-terms). |
| [Substo](https://substo.com/) | “Turn a video idea into a script.” The three steps use a one-lamp video example. Updated the wordmark, tagline, request and support links. Replaced the public menu’s protected Studio destination. | Published [help](https://substo.com/support), [privacy](https://substo.com/privacy-policy) and [terms](https://substo.com/terms-of-service). The owner chose short notices. The earlier full drafts remain unpublished at the internal slugs `privacy-policy-full-review` and `terms-of-service-full-review`. |

Substo uses its existing public phone link on all three pages. The number matched the published footer. No call was placed. Monitoring remains unconfirmed. Estio notices use the same mail link as the public support page. No message was sent. The homepage examples use text and icons. They do not contain real client records or product screenshots.

## Signed-out checks

- Used a separate browser profile. Opened both roots, both support pages, both sets of standard policy addresses and Estio’s two supplementary notices at 390 and 1440 CSS pixels. All ten pages loaded with the expected headings. No horizontal overflow was measured.
- Opened the mobile menus and checked the request links. Used Enter to close and reopen the first FAQ on each homepage. Followed the first mobile action and the final desktop action to each app’s own `/sign-up`. Both showed **Request early access**. The existing-account links opened the corresponding Clerk email and password forms. No live application was submitted.
- Reopened the new Substo pages after saving. Checked both short notices against the saved previews. Checked the phone destination on each page and both footer links. Estio’s footer links reach the main policies and the supplementary notices.

## Estio terms update

After the owner approved revisions, updated [Terms of Service](https://estio.co/terms-of-service) in Webbuilder. Kept the public address and existing account, content and service provisions. Added an early access summary and described CRM, Studio and Webbuilder. Clarified that the GoHighLevel integration applies when connected. Removed the incomplete governing law provision without selecting a jurisdiction. The operator still needs to review the full terms.

Before publication, copied the original sections into a private draft named “Estio terms · Previous version · 26 December 2025”. Reopened it and verified that the editor content matched the original. Its address returned 404 to a signed-out visitor. To restore the old copy, use the draft’s sections in the current terms page. Keep the archive unpublished.

Reopened the published editor and checked the saved sections against the intended revision. Signed-out checks at 390 and 1440 CSS pixels found all 12 headings, no horizontal overflow and no marketplace description or jurisdiction placeholder. Followed the links to the two early access notices, support and the privacy policy. All four opened the expected pages.

## Code and outstanding checks

The serving template still includes property search on Estio and newsletter controls on both sites. The branch uses the product header and footer on verified platform homepages with an enabled standard signup action. An explicit Product hero setting takes precedence. The renderer follows the registration mode for legacy hero and action buttons and the existing inline Estio request link. Customer sites receive no platform registration context. Retest the published pages after deploying the branch, including the header, footer and signup actions. Replace the legacy sections with the dedicated product components when editing the designs next.

The [verification run](verification.md#test-outcomes) passed 269 focused checks and 42 isolated database checks. The shared production build completed with 113 static pages and test configuration. The scoped native TypeScript run produced the same 21 diagnostics in 12 unchanged files as the previous run. A complete standard typecheck remains outstanding.

Clerk MCP returned “Authentication required” for application inventory, browser session creation and the connection check. Public sign-in forms were accessible. The build and fixture runs cannot establish real invitation delivery or acceptance. The [provider and release checks](verification.md) still apply. Have the operator review both full policies and the older support claims before promotion.

DearBuild supplied partial history for both editions. *Map Domains to Platform Workspaces*, position 27, described platform root domains. *Minimal auth frame + SIM Relay to builder*, position 24, reported removal of the newsletter. The live footer still showed the newsletter control. The signed-out checks establish the serving behavior.
