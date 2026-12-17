# Ask AI in Estio and Substo

17 December 2026. Local candidate based on `2e082c33`. Both editions use these components. The same routes and server actions still own the conversations.

## Entry points

The inventory covers the shared `ASK_AI` label, literal labels, panel consumers, context actions and links into a conversation.

| Route or entry | Interaction | Scope and dependencies |
| --- | --- | --- |
| `/studio/library/[recordId]` | Open Ask AI from the source toolbar. Discuss a takeaway, draft from findings, open a linked brief, or switch between research and creation. | `SourceAssistant` keeps separate text and provider state for research and creation. Source runs stay under the current app, Location, account and record. Archive, evidence, template, related search and creation permissions still come from the source page. The `knowledgeActions` slot remains in the conversation. |
| `/studio/content/create` | Start a draft or review a specific proposal. Source and ordinary draft URLs continue to use their existing redirects. | `AgentPage` hosts `AgentChat` and the draft. The account and Location scope and draft session identify the conversation. A selection in the Draft panel opens an edit request for review before sending. |
| `/studio/content/[recordId]` | Script selection, Write script, and storyboard shot or plan actions open the writing conversation. Edit mode offers project, clip and transcript actions. | `ScriptWritingAgent` uses the authorized record conversation. Write script retains the subscription-only request. `AgentDock` uses the separate video project thread, existing Mac action and Stop control. Details has no panel. |
| `/studio/knowledge/subjects/[subjectId]` | Ask about a subject, topic, section or selected text. Discuss a proposal, set up a subject or learn from a project or paste. | The subject page gates chat during impersonation. Learning and decisions retain their own permissions. Subject and proposal questions keep separate drafts. Only the subject thread offers search scope. The current scope stays visible on the settings control. |
| Knowledge setup, evidence and Library links | New subject setup can open `?chat=setup`. Evidence links can open `?chat=<turn>`. The Library supports `?chat=knowledge` and focused proposal links. | These links open the existing destination. No new chat runs on the linking screen. The project learning control still supplies its selected device and policy. |
| `/admin/onboarding` and `/studio/onboarding` | Business profile uses the shared panel. On a phone, Fill in directly closes the sheet and focuses the profile field. | `OnboardingPage` keys the screen by app, Location, user and edit access. `OnboardingScreen` retains its existing research, setup, locked, admin and read-only states. It uses `/api/onboarding`. |
| `/admin/live-assist` and `/admin/live-assist/sessions/[id]` | Ask AI is a mode of a live session. It keeps the session transcript, microphone and Advanced model controls together. | `QuickFieldAssist` still uses the authorized session messages and assistant endpoints. A voice turn preserves a typed question. The question has a label, focus indicator and cost notice. The public participant view and usage reports only identify the mode. |
| `/admin/content/home` and `/admin/content/pages/[id]`, including new pages | The visual editor has an Ask AI action on each block. A labelled Dialog collects one instruction. | `BlockEditor` keeps the instruction for each section on close. Generate Changes still invokes `refineBlockContent` with that block and the active Location. No conversation or new tools were added. |

Live Assist already uses the full screen for its shared session. A second transcript would split that session. The website action has no conversation history. The voice library helper, CRM message tools, Build conversations, Brainstorm rounds and public session labels remain independent.

## Panel behavior

- At 1024 CSS pixels and above, the panel docks on the right. Drag the divider or focus it and use the arrow keys, Home or End. Its accessible value reflects the available width. A narrower layout retains the preferred width for later.
- On narrower screens, the same mounted conversation moves into a labelled Radix Sheet. Escape closes settings first. A second Escape closes the panel and returns focus. The profile and source actions can return to a specific field or tab.
- The composer keeps paid authorization and enabled web research visible. Settings holds provider, readiness, evidence, length and optional tools where available. A new web request still needs opt-in. Closing the panel stops dictation. It leaves admitted work and unsent drafts intact.
- Draft preservation covers closing, reopening and changing the viewport within the same mounted context. The existing Knowledge session storage rules still apply. The change adds no persistent storage for message text.

## Offline evidence

The focused suite passed 94 tests. Run it from the repository root with the JSX test configuration.

```sh
TSX_TSCONFIG_PATH=tsconfig.jsx-test.json node --experimental-test-module-mocks --import tsx --test --test-concurrency=1 \
  'app/(main)/studio/(tenant)/knowledge/knowledge-screens.test.tsx' \
  'app/(main)/studio/_components/agent-chat.test.tsx' \
  'app/(main)/studio/_components/workspace/workspace-render.test.tsx' \
  lib/onboarding/screen-state.test.ts \
  lib/viewings/sessions/quick-assist-cost.test.ts \
  studio/tests/assistant-panel-browser.test.ts \
  studio/tests/knowledge-subject-layout-browser.test.ts \
  studio/tests/video-synthesis-reader-browser.test.ts
```

- The assistant browser fixture checks mouse and keyboard sizing, persisted width, draft retention in both directions across the breakpoint, two-stage Escape, separate provider choices, web opt-in, a staged selection, and the source action slot. It checks mobile profile editing, locked access, and separate website section instructions. It rejects writes.
- The Knowledge layout fixture checks light and dark states at 320, 360, 390, 430, 768 and 1280 pixels. It checks separate proposal and subject drafts, preserved search scope, focus return and evidence navigation. The rendered tests exclude restricted learning and proposal tools.
- The video fixture exercises the source-to-creation handoff, retry identity, evidence and saved selections with local responses. Rendered workspace tests cover clip focus, disabled controls and Stop. Live Assist coverage here includes its pricing and model selection tests.
- `git diff --check` passed. The first Knowledge screen invocation lacked the JSX test configuration. The configured rerun passed.

## Integration and limits

Keep the existing `KnowledgeChatPanel` context keys, `SourceAssistant.knowledgeActions`, `control`, `active`, `toolbar` and `chat` bindings in the parent changes. Keep the content workspace's separate writing and video state. The workspace owns clip and transcript prefills. A prefill can still replace a typed video instruction at that boundary. The parent can merge or confirm those prefills before setting the draft.

No new route, migration or provider capability is required. The parent owns shared progress and integration. This run used synthetic fixtures and local Chrome. Signed-in sessions, physical phones, screen readers, real microphones and the live session UI need acceptance. No full build, typecheck, provider call or production action ran.
