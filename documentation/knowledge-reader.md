# Shared approved Knowledge reader

Every consumer reads approved Knowledge through one reader, `studio.studio_knowledge_read(location, subject, tool, input, audience)`. It runs the agent's own read tools (`list_outline`, `search_knowledge`, `read_section`, `read_source_chunk`) over approved, current takeaways only. Results carry section ids and revisions, which are the citations. `read_code` is the agent's local companion to it and reads allow-listed repositories on the Mac.

- **Audience.** `owner` returns evidence references and approved citation quotes. `public` never returns evidence references or source text; `read_source_chunk` is refused.
- **Ask AI.** The subject panel's **Ask** tab calls `studio_ask_knowledge`, which runs the single Knowledge agent on the owner's Mac. The reply cites sections by id, and `studio_read_knowledge_answer` keeps only ids that are approved sections of the subject. **Paste & setup** keeps the earlier conversation for pasting a source, thread learning and setup, so the old Ask AI contract stays until those move to the agent (Phase 4).
- **Video and script research.** `studio_our_business_context` now adds an `outline` read through the reader with the `public` audience, next to the Our business summary and brief.
- **Coding agents.** `scripts/knowledge-mcp.ts` is a read-only MCP server over the same reader plus `read_code` for the repository it runs in. Enable it in Claude Code with
  `claude mcp add estio-knowledge -e DIRECT_URL=… -e KNOWLEDGE_LOCATION_ID=… -e KNOWLEDGE_SUBJECT_ID=… -- npx tsx scripts/knowledge-mcp.ts`
  (take `DIRECT_URL` from `.env.prod`; do not commit it). For Codex add the same command under `[mcp_servers.estio-knowledge]` in `~/.codex/config.toml`.

## Search quality and local embeddings

`scripts/knowledge-search-quality.ts` replays 20 owner questions (9 exact wording, 11 paraphrases; ids only, no private text) through `search_knowledge` and reports recall@5. Measured on production on 2026-12-06: whole questions 0.40 (4/9 exact, 4/11 paraphrase, so 7 paraphrase misses); content words only 0.40; the single longest word 0.60 (8/11 paraphrase). Most misses return no results at all, because the search needs every word to match, not because the right takeaway is out of reach. **Recommendation:** do not add embeddings yet. First rank on any matching word (OR with `ts_rank`) and add aliases or synonyms for the vocabulary gaps (viewport/screen, font size/type scale, banned/never say, release/deploy), then rerun the script. Build the local embedding worker only if paraphrase recall stays clearly below exact-wording recall after that.
