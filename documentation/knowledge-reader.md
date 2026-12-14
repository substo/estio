# Shared approved Knowledge reader

Ask AI and the companion's approved Knowledge tools use `studio.studio_knowledge_read(location, subject, tool, input, audience)`. Its v2 branch reads approved current Statements. It returns section IDs and revision numbers for citations. Only a registered project learning run can use the companion’s `read_code` tool. It reads a redacted committed snapshot on the paired Mac.

- **Audience.** `owner` returns evidence references and saved citation quotes. `public` returns an empty outline and search, and refuses section and source reads. Public pages serve Website publications.
- **Ask AI.** The subject panel's **Ask** tab calls `studio_ask_knowledge`, which runs the single Knowledge agent on the owner's Mac. The reply cites sections by id, and `studio_read_knowledge_answer` keeps only ids that are approved sections of the subject. **Paste & setup** keeps the earlier conversation for pasting a source, thread learning and setup, so the old Ask AI contract stays until those move to the agent (Phase 4).
- **Video and script research.** `studio_our_business_context` now adds an `outline` read through the owner reader for the authorized Location, next to the Our business summary and brief.
- **Coding agents.** The old `scripts/knowledge-mcp.ts` executable is disabled. Phase 5.6 will add a project-scoped, authenticated reader.

## Search quality and local embeddings

`scripts/knowledge-search-quality.ts` replays 20 owner questions (9 exact wording, 11 paraphrases; ids only, no private text) through `search_knowledge` and reports recall@5; `agent` mode runs one real Claude session with the read tools and counts a question as found when any of its searches returned the expected takeaway in the top 5. Measured on production on 2026-12-06: before any change, whole questions 0.40 (7 of 11 paraphrases missed) because search needed every word to match; after ranking on any matching word, raw questions 0.90 and content words 0.95; the agent 1.00 (20/20, 21 searches). **Recommendation:** the agent rephrases its own searches (the rule is in the skill and the `search_knowledge` description), and Knowledge keeps no hand-maintained word lists. If agent recall stays clearly below 0.9 as the subject grows, add local embeddings and fuse them with the lexical ranking by reciprocal rank fusion. Until then skip them.
