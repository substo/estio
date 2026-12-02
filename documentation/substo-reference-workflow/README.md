# Substo reference-workflow evidence (2026-11-18)

These are dated snapshots from the end-to-end Substo test on 2026-11-18. That test ran a reference video through to a script and saved the business profile. They were written outside the repository, in `~/Downloads/Substo-reference-workflow`, and moved here on 2026-12-02. The summary lives in [substo-reference-workflow-test.md](../substo-reference-workflow-test.md).

They describe the app as it was on that date. When a newer document disagrees (for example [AI workflows](../ai-workflows.md) or [Knowledge Base](../knowledge-base.md)), the newer document wins. The Knowledge Base treats these files as dated internal evidence: a Repository docs source with the default `documentation/**` globs ingests them, and its curator supersedes facts that later sources revise.

| File | What it is | Origin |
|---|---|---|
| [live-results.md](live-results.md) | Live test results: what was saved, verified and left as gaps | Codex, T3 thread "Library - Video Idea Workflow" |
| [crm-ai-capability-audit.md](crm-ai-capability-audit.md) | Read-only audit of AI capability boundaries across CRM and Studio, plus a later implementation-status section | Codex sub-thread "Audit app-wide AI capability boundaries"; Claude Sonnet 5.5 appended the status section |
| [profile-evidence-report.md](profile-evidence-report.md) | How Substo's business profile was researched, drafted and saved | Codex sub-thread "Analyze Substo and prepare its business profile" |
| [research-brief.md](research-brief.md) | Research and filming brief from the reference video (MrBeast / Think Media) | Codex, parent thread |

Not kept here:

- **Archive only:** the before/after profile JSON (private business data, already saved in the app), the intermediate save-command and draft JSON, and the schema copy (the source is `lib/business-profile/schema.ts`). The archive is `~/Documents/Substo/archive/Substo-reference-workflow-2026-11-18.tar.gz` on the owner's Mac.
- **Regenerable:** the transcripts and YouTube caption and metadata files. The reference videos are saved in the Substo Library as records `291af992-3d9a-4178-b730-8b33fb04c596` and `327b7d30-af49-4605-9fda-c8505a6011cb`.
- **Already in the app:** the script draft, saved as Studio content `f93ee1ea-a95e-41fa-8305-da6e36edcf6e`.

Where the files below name sibling files (for example `substo-script-draft.md` or `*.json` commands), those are in the archive.
