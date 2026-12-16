# Library synthesis and reuse

## Owner outcome

A creator should be able to explain the main idea in 30 seconds. They should be able to reuse a complete idea in the existing source Assistant. Keep the saved points and exact quotations available. Keep the results on the video until the user explicitly shares them. Retain the Notes and Script tabs.

## Shared contract for 4.15 and 4.16

The server owns the optional field `synthesis?: VideoSynthesisState` on KnowledgeOutline and exports the following types from lib/studio/video-synthesis.ts. The reader passes this field through videoTakeawaysView. The reader can use compatible structural types in its isolated tests before integration.

```ts
type VideoSynthesisBlock = { title: string; text: string; refs: string[] }
type VideoSynthesisConcept = VideoSynthesisBlock & {
  kind: "method" | "idea" | "viewpoint" | "question";
  details: VideoSynthesisBlock[];
  steps: VideoSynthesisBlock[];
}
type VideoSynthesis = {
  overview: VideoSynthesisBlock;
  concepts: VideoSynthesisConcept[];
  ideas: { title: string; angle: string; hook: string; payoff: string; refs: string[] }[];
}
type VideoSynthesisState = {
  status: "queued" | "running" | "ready" | "failed" | "stale" | "unavailable";
  result?: VideoSynthesis;
  completed?: number;
  total?: number;
}
```

Each ref is a saved finding key from knowledge-outline.ts, mapped to its current authorized point and exact citations. An absent state means no synthesis yet. Display a ready synthesis only against the matching current complete read. Never treat a creative suggestion as a source assertion. Retain attribution, disagreement and caveats.

- 4.15 covers the durable, bounded AI stage, command, background completion and server validation. The explicit action at /studio/knowledge/extractions/api uses the existing command envelope with action "synthesizeVideo", outlineId, requestId and studioTextConsent("subscription", true). A successful response lets the client refresh. New authorized video reads can include synthesis on completion. Older reads need an explicit start. Viewing a source never starts a model.
- 4.16 covers the Library Knowledge panel. Show the big idea, connected concepts, optional workflows, numbered quote previews, all points on demand and a Brainstorm area. Offer distinct proposed directions. Make the creative context editable and usable inside Studio. Keep goal, tool, evidence, optional examples, and proposed changes separate.
- 4.17 covers integration of the selected context with existing Studio idea, creation and Knowledge destination flows. Keep saved work, access checks and consent intact. Verify phone, desktop, keyboard, revision changes, restart, duplicate submission, failure and retry. Exercise a demonstration with nonconsecutive evidence, a discussion, and competing readings. Verify the whole release once after integration.

## Acceptance example

A presenter first explains the purpose of testing a design system. Later they reject a hero element, compare versions and promote the winner to a reusable rule. The synthesis should join those moments with supporting references. A sponsor interlude belongs in the raw points. A suggested video testing the rule on an unseen page is a new idea. The system should also recognize sources with no procedure at all. No hard-coded topic examples belong in production.
