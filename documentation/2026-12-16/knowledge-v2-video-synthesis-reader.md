# Library video reader and Studio handoff

The Knowledge tab opens with the saved main insight when the current read has a ready synthesis. A creator can expand connected concepts, compare attributed views and read conditions beside the evidence. Supported methods show their saved sequence. The numbered quote previews use the original text, time range and source type. Repeated references share a preview within each block. A merged point still resolves each referenced finding to its own passage.

All saved points remain behind one disclosure. This includes earlier points during a replacement read. Older complete reads offer **Organize saved points**, which sends the existing outline ID and subscription consent. Active work refreshes with backoff. Browsing, copying and shortlisting do not start a model. The existing destination controls still ask for consent to share.

Brainstorm presents the proposed angle, hook and payoff separately from the source. The shortlist stays in the current browser and is scoped to the account, Location, source and read. The editable brief keeps the goal, proposed change, tool, constraints and optional example separate from the saved evidence. The creator can copy a concept brief or open an idea brief in the source Assistant.

Opening a brief keeps the current draft and unsent message. The creator chooses when to send. The send includes the outline, source version and exact finding identities. The creation service checks them against the current linked source and read before it starts a turn. The model receives the brief with the source excerpts marked as reference data. Applying the proposed script still requires the existing **Use as Script** action. My notes and the Script tab remain available. No shortlist or brief automatically shares Knowledge.

## Checks

The targeted run covered these files.

- `lib/studio/agent.test.ts`
- `lib/studio/knowledge-outline.test.ts`
- `studio/tests/video-knowledge-map.test.ts`
- `studio/tests/video-destination-browser.test.ts`
- `studio/tests/video-synthesis-reader-browser.test.ts`

The synthetic Chromium fixture exercised 1,280 × 850, 360 × 700 and 320 × 640 viewports. It checked the overview position, wrapped controls and quote previews with hover, keyboard and touch. It exercised the 62-point disclosure, nonconsecutive quotes, repeated and missing refs, competing views, conditions, two supported steps, clipboard use and a shortlist after reload. It kept the edited brief through a read error and rejected a stale brief without clearing the Assistant message. It also checked My notes, duplicate submit, uncertain response replay, explicit script approval, active refresh, stopped refresh, permission loss and empty results. The existing destination fixture also passed at 1,280, 360 and 320 pixels.

Strict TypeScript passed for the changed entries and their imports. A separate repository-wide check reported errors outside this change, including the SSO route and SIMRelay. The browser fixtures use synthetic data and intercepted requests. They establish the UI and command contract. They do not establish worker completion, database isolation or provider output quality.

## Integration

Merge this checkout with the synthesis producer and migration. Check the real extraction command, saved-result reload and creation guard together with synthetic database data. The coordinator owns the integrated release and signed-in checks. The Agent's existing passage snapshot still records citations the model reads through its tools. The selected Library brief enters as source context with verified finding IDs at submission. It does not create permanent Agent passage selections or approve a Knowledge destination.
