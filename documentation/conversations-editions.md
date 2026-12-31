# Conversations in Estio and Substo

Reviewed on 31 December 2026 for `/admin/conversations`. Both editions use one page. Access comes from the signed-in account and active workspace.

| Feature | Estio | Substo |
| --- | --- | --- |
| Inbox | My Contacts by default. Only workspace admins can switch to All Contacts. | My Contacts by default. Only brand admins can switch to All Contacts. |
| Search and organization | Search, archive, trash, restore, tasks and deals. Admins can open conversation settings. | Same inbox actions. Provider settings and real estate campaigns stay hidden. |
| New conversation | Open a new or existing contact. Lead import is available. | Choose a permitted existing contact with email or phone. An archived thread opens in Archive. Restore trashed threads first. |
| Reply | Connected channels support sending, scheduling, media and sync. Check uncertain delivery before retrying. | Draft, revise, preview a translation and copy for manual sharing. Copy leaves the draft intact. No automatic delivery, upload, resend or provider sync. |
| AI drafts | The coordinator keeps property context and pending import checks. | Use the configured text route and up to 20 recent visible messages. Exclude failed messages, drafts and private property evidence. Release the reply for review after the access check and history write. |
| Deals | Require a linked conversation. Keep property enrichment and the real estate context. | Require a linked conversation. Use only the selected participant for drafts and notes. Skip property enrichment. |
| Sidebar | Contact, Knowledge, tasks, AI history, property, viewing and authorized trace details. | Contact, Knowledge, tasks and permitted AI history. Skip provider checks, property, viewing and full trace controls. |
| Selection | Translate, find contacts, propose tasks, run custom prompts, summarize, import leads and suggest viewings. | Translate, find contacts, propose tasks, run custom prompts and summarize business or creator commitments. |
| Internal notes | Keep specific requirements, exclusions and viewing details. | Keep project facts, constraints, commitments and next steps. Ignore property workflows. |

Open **Draft options** in the composer to change the model or reply length. The toolbar shows the reply language. Estio keeps the delivery channel and warns when it translates before sending. Substo copies the reviewed reply.

Drafts use session storage scoped to account, workspace and conversation. The app leaves older unowned drafts in their original storage key. It cannot safely assign them to the next user.

Single and batch summaries share one save action. Check the original contact again before saving. Ignore deleted entries when checking recent duplicates. If the response lacks confirmation, check the activity log before retrying. The client does not retry the write automatically.

## Working through the inbox

The inbox uses two rows. The first puts contact scope beside Chats, Deals, Tasks and the settings gear. Narrow panes use labelled icons. The second keeps search, mailbox, chat status and actions together. Search expands in place. Estio connection status sits below the list.

All Contacts requires the active workspace administrator role, even for members with wider access on the separate Contacts page. The inbox applies this rule to direct links, search, tasks, deal timelines and live messages. This replaces the earlier inbox scope guidance in both editions.

The Chat view selector applies to active chats. Search, Archive, Trash, Deals and Tasks retain their own controls. Views query the selected assignment scope beyond the loaded page. The first page refreshes each minute while visible and on focus. Use Refresh chats after loading more rows.

| View | What qualifies |
| --- | --- |
| All | Active conversations in the current scope. |
| Needs reply | The latest visible chat message came from the contact. Read status has no effect. |
| AI ready | A pending, unexpired suggestion belongs to this contact and conversation. A newer message invalidates it. |
| Send failed | The latest outgoing delivery attempt failed. Notes and future scheduled sends do not clear it. A successful retry clears it. |
| Waiting | The latest recorded chat message went out. A manual copy does not establish delivery. |
| Follow up due | An open task reached its deadline, or the team has waited for a reply for the configured period. A due task takes precedence. |

Notes, calls, internal evidence and failed or scheduled sends do not count as replies. Waiting reminders are off by default. Choose 1 to 30 days in Conversations settings to enable them. The reminder uses elapsed 24-hour days. It does not create tasks or contact customers. A reply clears the waiting condition. Existing due tasks remain until staff resolve them.

Use **Draft a reply** under the latest incoming text message to review an alternative. **Use in composer** appears when the composer is empty. Otherwise, copy the alternative without replacing existing work. **Create task** starts with the message text. Edit the title, description and optional local due time before saving. Save checks the current assignment and contact again. Existing task sync and reminder settings apply.

**Owner and snooze** shows the current owner. An administrator can transfer all chats for that contact to another current member. The confirmation names the contact and new owner and warns that reloading may lose unsaved work. A changed owner stops the transfer. If the result is uncertain, the dialog checks the current owner without repeating the transfer. Each user can snooze up to 100 chats per workspace on this browser until 9 am tomorrow or in a week. Needs reply and Follow up due hide these chats. All still shows them. Undo a snooze in the same dialog. The next attention refresh wakes chats when the incoming message count changes.

**Next steps** quotes the latest request and flags earlier statements to check. It cannot confirm an agreement. Staff can check approved Knowledge and its references without adding them to a customer draft. Estio links to viewing and requirements review. Substo keeps the review focused on the business request. Opening the panel makes no CRM changes. Cancellations prompt review of the original arrangement. Contact stop requests take priority over new bookings.

## How teams guide AI replies

Administrators using their own account can open **Conversation settings** from the inbox. Members and people using impersonation do not see the link. The settings page also checks access directly.

**Set up with AI** prepares a proposed writing style and a fictional exchange. The CRM text route receives confirmed business summary, offer, audience, tone, writing preferences and preferred or avoided words. It does not read customer chats, phone fields or the contact directory. The request uses the workspace AI connection and may incur charges. Without profile guidance, AI proposes a general style. The business profile link opens the existing onboarding flow for the current edition.

**Friendly**, **Professional** and **Brief** show instant examples without a model call. Compare a proposed change with the current style or undo the change before saving. Save reply settings applies the writing style to future drafts. It keeps existing skill choices, extra instructions, reminders and the guidance switch unless the administrator changes them. Version history can restore an earlier style. An invalid response or a loss of access cannot save or apply a proposal.

Open **Customize style, skills and follow-ups** for manual controls. Set a writing style, select a procedure, add team instructions and try a made-up message. The offline preview checks English phrases and shows a fixed example. It does not generate a reply or contact a model. Other languages can still use the normal draft and translation paths. Each workspace stores its own versioned settings and audit trail. A conflicting save preserves the local edits for review.

- Estio supports viewings, property search, objections, offers, paperwork and cancellations. Advanced policies can disable a matching skill. Language, voice, background policies and team learning remain separate controls.
- Substo supports calls, partnerships, support, quotes and cancellations. It uses the brand’s CRM text route. A deal draft uses only the chosen participant.
- The operator’s request and latest incoming text guide skill choice. A rewrite keeps the existing draft as its starting point. General requests need no sales procedure. Team instructions cannot grant access, send messages or authorize a commitment. Staff Knowledge stays separate.
- **Refine** applies feedback to this reply. **Undo** restores the exact previous text until a manual edit or a context change. Quick suggestions wait for review. Incomplete results, missing connections and changed conversations cannot become new suggestions. The editor receives a complete reply after the final permission check.

A new message or participant change resets the pending suggestion list. A delayed acceptance cannot replace a reply edited during review. A suggestion may already have left the server queue when the editor discards the delayed result. Using a suggestion never sends it.

Open **What shaped this reply?** on a new suggestion to see the model and available guidance labels. Draft history records the model, selected skill when applicable, settings version and source categories. Labels omit the wording of preferences and instructions. Earlier records keep their original history.

### Rehearsal and changes

Each skill starts with a fictional enquiry that matches its procedure. Switching skills preserves any samples you type until the page reloads. **Reset sample** restores the selected example. The preview identifies a different match and tells you when a skill is off. You can enable a skill locally for a test before saving it.

**Test with AI** is optional for fictional samples that match an enabled skill. The configured CRM route receives the sample and unsaved guidance. Standard usage charges can apply. The test records usage without saving a draft, opening a customer thread or contacting anyone. An edit clears the result. Losing admin access during generation prevents display.

Admins can also select one of up to 25 recent chats. Only the matching skill ID comes back from the text check. This mode never calls a model. The browser applies unsaved toggles and shows the example and guidance. Review the most recent 20 saved configurations or the defaults before restoring one. Restoring writes a new version. A concurrent edit stops the restore.

Estio checks team guidance when preparing a background suggestion. Disabled skills, stop requests and cancellation language pause those drafts. An inbox reminder never enables sending. Substo does not run the Estio scheduler.

**Reply guidance** appears after editing a generated reply. The default applies the correction once. Type a separate writing preference to save it for that contact. Review or remove it from the AI menu. The next draft reads it only when reply rules are enabled. Removing it clears the text and invalidates earlier editors.

**Suggest a team rule** submits just the proposed wording. Administrators review the oldest 20 pending suggestions and see approval and dismissal counts under **Team rule suggestions**. Approval adds the wording to the saved style and creates a settings revision in one transaction. Dismissal leaves the style unchanged. Duplicate wording cannot create a second proposal. Use version history to reverse an approval. Review any later changes before restoring. Counts describe decisions, not reply quality.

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
| Estio | Suggestion review and job scope | `direct-rule-ae27e1f8-65b0-4d06-9130-b5e519d079c3` v2 | `direct-original-ae27e1f8-65b0-4d06-9130-b5e519d079c3` v1 |
| Estio | Draft routing and skill selection | `direct-rule-26b2e9e5-ec87-4965-b0e1-0415a5744f04` v2 | `direct-original-26b2e9e5-ec87-4965-b0e1-0415a5744f04` v1 |
| Estio | Workspace reply settings | `direct-rule-4637fb12-b214-4617-bfea-a77ee96f5f1c` v2 | `direct-original-4637fb12-b214-4617-bfea-a77ee96f5f1c` v1 |
| Estio | Inbox views | `direct-rule-e2461e58-5a2d-483d-a735-07725af58380` v2 | `direct-original-e2461e58-5a2d-483d-a735-07725af58380` v1 |
| Estio | Reply and task proposals | `direct-rule-5ecea608-f527-48d3-b535-34228a661d8d` v2 | `direct-original-5ecea608-f527-48d3-b535-34228a661d8d` v1 |
| Estio | Follow-up timing | `direct-rule-5f9afdf5-3e7f-4fca-9bc3-1a518dda9e2f` v2 | `direct-original-5f9afdf5-3e7f-4fca-9bc3-1a518dda9e2f` v1 |
| Estio | Feedback and Undo | `direct-rule-3a96e0d1-4c3c-443c-83a8-9cdc30c888bf` v2 | `direct-original-3a96e0d1-4c3c-443c-83a8-9cdc30c888bf` v1 |
| Estio | Incomplete and stale drafts | `direct-rule-66c16f20-38d6-4756-a068-25733ab1f3b3` v2 | `direct-original-66c16f20-38d6-4756-a068-25733ab1f3b3` v1 |
| Substo | Suggestion review and job scope | `direct-rule-93dcff7e-5b16-4b2b-8f58-e4b5895b8b2e` v2 | `direct-original-93dcff7e-5b16-4b2b-8f58-e4b5895b8b2e` v1 |
| Substo | Draft routing and skill selection | `direct-rule-2b2cfff4-06ce-483f-9e74-a924836fefac` v2 | `direct-original-2b2cfff4-06ce-483f-9e74-a924836fefac` v1 |
| Substo | Workspace reply settings | `direct-rule-4ac863ab-eab0-4e65-b2e0-9d96c6700a2f` v2 | `direct-original-4ac863ab-eab0-4e65-b2e0-9d96c6700a2f` v1 |
| Substo | Inbox views | `direct-rule-ef556d03-d0b4-4098-b6d1-02055eb51c70` v2 | `direct-original-ef556d03-d0b4-4098-b6d1-02055eb51c70` v1 |
| Substo | Reply and task proposals | `direct-rule-30529ae6-680b-49c7-8599-6e65fc58ba3f` v2 | `direct-original-30529ae6-680b-49c7-8599-6e65fc58ba3f` v1 |
| Substo | Follow-up timing | `direct-rule-30899ce5-957c-475d-8035-0ccedb461e2b` v2 | `direct-original-30899ce5-957c-475d-8035-0ccedb461e2b` v1 |
| Substo | Feedback and Undo | `direct-rule-89dd280d-5afa-49a8-9db8-70e430464804` v2 | `direct-original-89dd280d-5afa-49a8-9db8-70e430464804` v1 |
| Substo | Incomplete and stale drafts | `direct-rule-164422dd-13ba-4ea3-9ef7-6e650bd8e8de` v2 | `direct-original-164422dd-13ba-4ea3-9ef7-6e650bd8e8de` v1 |
| Estio | Specialist skills and background drafts | `direct-rule-2204b30e-93de-4f86-9611-6fa38ff29da8` v2 | `direct-original-2204b30e-93de-4f86-9611-6fa38ff29da8` v1 |
| Estio | Ownership, snooze and staff review | `direct-rule-2bb31696-e1fe-463b-85b1-c2ccc4f43b6d` v2 | `direct-original-2bb31696-e1fe-463b-85b1-c2ccc4f43b6d` v1 |
| Estio | Skill preview and version history | `direct-rule-faaaa70c-bf13-41b9-a4b7-07a476bcc010` v2 | `direct-original-faaaa70c-bf13-41b9-a4b7-07a476bcc010` v1 |
| Estio | Contact preferences and team approval | `direct-rule-93290b5b-36ee-4697-9292-3a823fc8e1a9` v2 | `direct-original-93290b5b-36ee-4697-9292-3a823fc8e1a9` v1 |
| Substo | Specialist skills and background drafts | `direct-rule-3b70bfe0-fb4f-4fea-b036-f6c6cee0bb17` v2 | `direct-original-3b70bfe0-fb4f-4fea-b036-f6c6cee0bb17` v1 |
| Substo | Ownership, snooze and staff review | `direct-rule-0007e446-6a88-410c-b3f7-bbab07c47caa` v2 | `direct-original-0007e446-6a88-410c-b3f7-bbab07c47caa` v1 |
| Substo | Skill preview and version history | `direct-rule-1a38e6e3-0a3c-42e7-94d3-b26039542f89` v2 | `direct-original-1a38e6e3-0a3c-42e7-94d3-b26039542f89` v1 |
| Substo | Contact preferences and team approval | `direct-rule-3ee6a036-21ea-4da3-9dc7-c7336b43170b` v2 | `direct-original-3ee6a036-21ea-4da3-9dc7-c7336b43170b` v1 |
| Estio | AI rehearsal and cancellations | `direct-rule-6bc4225e-c96b-477e-a25b-e399169fa6ad` v2 | `direct-original-6bc4225e-c96b-477e-a25b-e399169fa6ad` v1 |
| Substo | AI rehearsal and cancellations | `direct-rule-9a95c0d3-3dfd-4cc8-b26a-f8d01f012e68` v2 | `direct-original-9a95c0d3-3dfd-4cc8-b26a-f8d01f012e68` v1 |
| Estio | Review context, history and owner confirmation | `direct-rule-15a3aa83-027a-4760-a3a2-e9c22ffd8455` v2 | `direct-original-15a3aa83-027a-4760-a3a2-e9c22ffd8455` v1 |
| Substo | Review context, history and owner confirmation | `direct-rule-2cdd7c88-74f0-4ebd-910c-e682acf73199` v2 | `direct-original-2cdd7c88-74f0-4ebd-910c-e682acf73199` v1 |
| Estio | Per-skill examples and unsaved sample text | `direct-rule-296be9c3-bc12-4b6d-9a98-ffb4b2ece4c0` v2 | `direct-original-296be9c3-bc12-4b6d-9a98-ffb4b2ece4c0` v1 |
| Substo | Per-skill examples and unsaved sample text | `direct-rule-e50a5b91-340d-47d2-94c6-cc7a3456d6ab` v2 | `direct-original-e50a5b91-340d-47d2-94c6-cc7a3456d6ab` v1 |
| Estio | Inbox settings access | `direct-rule-b4ef262f-c4f6-47c2-aaca-239ba0a13283` v2 | `direct-original-b4ef262f-c4f6-47c2-aaca-239ba0a13283` v1 |
| Substo | Inbox settings access | `direct-rule-0807f89e-bc37-4344-bae6-53a20984145a` v2 | `direct-original-0807f89e-bc37-4344-bae6-53a20984145a` v1 |
| Estio | Compact inbox and administrator scope | `direct-rule-f6b3195a-e74d-4526-9bf6-68f5aa028ad4` v2 | `direct-original-f6b3195a-e74d-4526-9bf6-68f5aa028ad4` v1 |
| Substo | Compact inbox and administrator scope | `direct-rule-95faf3db-ad7b-44bb-871d-95d4e22da7e5` v2 | `direct-original-95faf3db-ad7b-44bb-871d-95d4e22da7e5` v1 |
| Estio | Guided reply setup and tone choices | `direct-rule-f29f5286-c7ff-4850-8a2b-611658d4046a` v2 | `direct-original-f29f5286-c7ff-4850-8a2b-611658d4046a` v1 |
| Substo | Guided reply setup and tone choices | `direct-rule-1c63f40e-14a2-4a0c-ade6-01bc81994107` v2 | `direct-original-1c63f40e-14a2-4a0c-ade6-01bc81994107` v1 |
| Estio | Compact reply composer | `direct-rule-431a3918-9b85-48f0-851d-43ac3d822977` v2 | `direct-original-431a3918-9b85-48f0-851d-43ac3d822977` v1 |
| Substo | Compact reply composer | `direct-rule-50bef9d0-e37b-4ae5-8f5e-358c2f4a3199` v2 | `direct-original-50bef9d0-e37b-4ae5-8f5e-358c2f4a3199` v1 |

The AI briefing may omit records when space runs out. Use Decisions and feedback to see the full history for each edition.

## Verification boundaries

Run `bash scripts/test-conversation-reply-learning.sh` with local PostgreSQL tools to check concurrent writes, approval rollback, contact reassignment, removal, history and the next draft. It uses a temporary socket-only database.

Use synthetic contacts for access, reassignment, archive, trash, phone layout and keyboard checks. Capture AI input with a test provider. Check the saved entry from the client after a successful response and after a lost response. Verify that a denied request cannot return a draft or trigger provider sync.

The browser fixtures use simulated server responses. The tests do not send customer messages or exercise live paid providers.
