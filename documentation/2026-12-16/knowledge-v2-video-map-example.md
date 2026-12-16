# Turn a reference website into a reusable design system

**Outcome** — Give an AI agent enough design rules to build an original landing page. Check whether the rules work on a second page.

This example uses the owner's description of the tutorial. The workflow below is a proposed adaptation for Studio. It does not claim that the presenter demonstrated every step. A real map must connect each claim about the video to its saved quote.

## What should transfer?

| Part | Keep | Let the creator change |
| --- | --- | --- |
| Goal | Reuse the visual language on a new page | Product, audience and call to action |
| Design rules | Roles for colours, type, rhythm and interaction | Exact colours, typefaces and spacing |
| Working examples | A few components that demonstrate the rules | Paper, an HTML canvas or the app's own components |
| Test | The system works on a layout absent from the reference | The second layout and its content |

## Make it without Paper

**1. Study a reference.** Choose a site you can use. Compare a phone view and a wide view. Find one detail that makes the design recognizable. For example, look at how the most important action stands out.

**2. Capture rules.** Use the repository's [extract-taste skill](../../.agents/skills/extract-taste/SKILL.md) to create an editable HTML canvas. Give colours names that describe their job. Record heading sizes, text widths, spacing and interaction states. Show a rendered example beside each rule.

**3. Build from the rules.** Give the agent the canvas, a different product brief and original copy. Have it build a landing page. Ask it to identify any element that needed a new rule.

**4. Check whether it transfers.** Build a pricing comparison that did not appear on the reference site. Test longer copy, a narrow screen and keyboard navigation. If both pages need the same fix, change the shared rule and check both pages again.

## Make a stronger video

Open with the reference, the canvas and the finished page side by side. Ask one question. **Can the same rules produce a second page the agent has never seen?**

Show one decision from start to finish. For example, change the primary action colour once and show both pages update. Then show a failure, such as a long heading on a phone. Repair the rule and replay the comparison. End with the editable canvas and a short brief viewers can reuse.

## What to keep together in Knowledge

Save the purpose, inputs, steps, conditions and test as one method. Attach each source quote to the step it supports. Keep the creator's proposed changes in a separate draft until they choose to share them. A tool name belongs with the step that uses it. It should not become a requirement without support from the source.
