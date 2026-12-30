# Conversations in Estio and Substo

Reviewed on 30 December 2026 for `/admin/conversations`. Both editions use one page. Access comes from the signed-in account and active workspace.

| Feature | Estio | Substo |
| --- | --- | --- |
| Inbox | My assignments by default. Authorized users can select all location contacts. | My assignments by default. Authorized users can select all brand contacts. |
| Search and organization | Search, archive, trash, restore, tasks and deals. Admins can open conversation settings. | Same inbox actions. Provider settings and real estate campaigns stay hidden. |
| New conversation | Open a new or existing contact. Lead import is available. | Choose a permitted existing contact with email or phone. An archived thread opens in Archive. Restore trashed threads first. |
| Reply | Connected channels support sending, scheduling, media and sync. Check uncertain delivery before retrying. | Draft, revise, preview a translation and copy for manual sharing. Copy leaves the draft intact. No automatic delivery, upload, resend or provider sync. |
| AI drafts | The coordinator keeps property context and pending import checks. | Use the configured text route and up to 20 recent visible messages. Exclude failed messages, drafts and private property evidence. Release the reply for review after the access check and history write. |
| Deals | Require a linked conversation. Keep property enrichment and the real estate context. | Require a linked conversation. Use only the selected participant for drafts and notes. Skip property enrichment. |
| Sidebar | Contact, Knowledge, tasks, AI history, property, viewing and authorized trace details. | Contact, Knowledge, tasks and permitted AI history. Skip provider checks, property, viewing and full trace controls. |
| Selection | Translate, find contacts, propose tasks, run custom prompts, summarize, import leads and suggest viewings. | Translate, find contacts, propose tasks, run custom prompts and summarize business or creator commitments. |
| Internal notes | Keep specific requirements, exclusions and viewing details. | Keep project facts, constraints, commitments and next steps. Ignore property workflows. |

Drafts use session storage scoped to account, workspace and conversation. The app leaves older unowned drafts in their original storage key. It cannot safely assign them to the next user.

Single and batch summaries share one save action. Check the original contact again before saving. Ignore deleted entries when checking recent duplicates. If the response lacks confirmation, check the activity log before retrying. The client does not retry the write automatically.

## DearBuild sources

The [DearBuild](https://estio.co/dearbuild) project is `estio-pilot`. Open the Conversations product `pilot-20261220-crm-conversations` and select the edition. These references identify accepted decisions and their original feedback. They do not establish deployment status.

| Edition | Decision | Accepted record | Source feedback |
| --- | --- | --- | --- |
| Estio | Inbox and delivery | `direct-rule-6e60f174-c3de-445d-b7ea-591d6e4ae1fe` v2 | `direct-original-6e60f174-c3de-445d-b7ea-591d6e4ae1fe` v1 |
| Estio | Drafts and summaries | `direct-rule-6c6771a9-fa2b-4ccc-a856-cc66edec3a2c` v2 | `direct-original-6c6771a9-fa2b-4ccc-a856-cc66edec3a2c` v1 |
| Estio | Activity notes | `direct-rule-e7f65757-b7b4-4cd1-9d06-45aeb03adb99` v2 | `direct-original-e7f65757-b7b4-4cd1-9d06-45aeb03adb99` v1 |
| Substo | Inbox and delivery | `direct-rule-2e2ab752-feb1-44c1-b07e-502b4d129b8b` v2 | `direct-original-2e2ab752-feb1-44c1-b07e-502b4d129b8b` v1 |
| Substo | Drafts and summaries | `direct-rule-22997d50-7c03-4eaf-ae0b-0a8e50bbb84f` v2 | `direct-original-22997d50-7c03-4eaf-ae0b-0a8e50bbb84f` v1 |
| Substo | Activity notes | `direct-rule-e9b7b29c-c2cb-40a2-aea4-376cf7d768b0` v2 | `direct-original-e9b7b29c-c2cb-40a2-aea4-376cf7d768b0` v1 |

## Verification boundaries

Use synthetic contacts for access, reassignment, archive, trash, phone layout and keyboard checks. Capture AI input with a test provider. Check the saved entry from the client after a successful response and after a lost response. Verify that a denied request cannot return a draft or trigger provider sync.

The browser fixtures use simulated server responses. The tests do not send customer messages or exercise live paid providers.
