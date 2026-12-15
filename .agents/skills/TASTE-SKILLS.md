# Taste skills (vendored)

`extract-taste` and `refine-taste` come from [ibelick/skills](https://github.com/ibelick/skills)
(page: https://www.ui-skills.com/skills/ibelick/extract-taste), commit
`9cbc21ecaadc099e4ba6478b051b615cbe9d066a` (2026-12-11). Licence: MIT, Copyright (c) 2026 Julien Thibeaut.
Each skill folder keeps the `LICENSE`. `extract-taste/canvas/annotate.js` is the vendored
`@neueface/annotate` build (MIT, same author), unchanged.

The files are upstream copies. Do not edit them here; replace the whole folder to update, then
re-run the checks below. Our only additions are `agents/openai.yaml` (Codex display metadata) and
this note.

## Where each tool finds them

One source of truth: `.agents/skills/<name>/`.

| Tool | Project skill location | How it gets these skills |
| --- | --- | --- |
| Codex | `.agents/skills/` | Directly. `agents/openai.yaml` gives the display name. |
| Gemini CLI | `.gemini/skills/` or the `.agents/skills/` alias | Directly, through the alias. |
| Claude Code | `.claude/skills/` | Symlinks `.claude/skills/<name>` → `../../.agents/skills/<name>`. |

## Repository conventions

- Canvases live in `design/taste/<slug>/`, not `taste/` at the repository root.
- Run the tools from the repository root: `node .agents/skills/extract-taste/measure.mjs …` and
  `node .agents/skills/refine-taste/session.mjs serve design/taste`.
- A copied source picture (`source.*`) stays out of Git; the skill writes a `.gitignore` for it.
- Optional user-level install (all projects, outside this repository): `npx skills add ibelick/skills`.

See [documentation/design-system.md](../../documentation/design-system.md) for the workflow.
