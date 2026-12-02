# Knowledge conversation stats, 2026-12-02

Aggregate counts only, from `scripts/knowledge-conversation-stats.ts` run on the owner's Mac against the allowlisted checkouts ~/Projects/Estio and ~/Projects/Estio-release (all history, all three agents). No message text was printed or stored. Calls and tokens are estimates: bytes/4 plus about 1,400 tokens of curator prompt per call. 'Before' reproduces the previous pipeline (2,000-character cut, 40-turn and 13 KB batches, 48-unit or 18 KB calls).

```
Window: everything. Checkouts: 2. Prompt overhead per call: about 1392 tokens.

claude_code
  source turns           2588 (2952 KB)
  previous pipeline      2576 turns (1974 KB) after redaction and the 2,000-character cut
  duplicates skipped     2576 turns (2825 KB) already read through T3 Code
  after duplicates       0 turns (0 KB), nothing cut
  empty messages dropped 0 turns (0 KB)
  final                  0 turns (0 KB) in 0 exchanges, 0 conversations; 0 exchanges too large to store whole

codex
  source turns           418 (656 KB)
  previous pipeline      418 turns (475 KB) after redaction and the 2,000-character cut
  duplicates skipped     418 turns (640 KB) already read through T3 Code
  after duplicates       0 turns (0 KB), nothing cut
  empty messages dropped 0 turns (0 KB)
  final                  0 turns (0 KB) in 0 exchanges, 0 conversations; 0 exchanges too large to store whole

t3_code
  source turns           3784 (4298 KB)
  previous pipeline      3782 turns (2991 KB) after redaction and the 2,000-character cut
  duplicates skipped     0 turns (0 KB) already read through T3 Code
  after duplicates       3782 turns (4202 KB), nothing cut
  empty messages dropped 132 turns (2 KB)
  final                  3650 turns (4199 KB) in 1080 exchanges, 286 conversations; 0 exchanges too large to store whole

Full backfill, estimated model calls and payload tokens (bytes/4 plus prompt overhead per call)
  before  444 conversations, 938 calls, 3369244 tokens
  after   286 conversations, 1080 exchanges, 292 records, 292 calls, 1791710 tokens (largest record 58724 tokens)
```

Reading the numbers: every Claude Code and Codex session of these checkouts was started by T3 Code, so all of them are now read once through T3 (the T3 record is kept). The final turn and byte counts are higher than the previous 'cut' figure because owner messages and final answers are no longer truncated; the saving is in duplicates, empty messages and, mostly, model calls: a conversation is one call instead of one call per few turns, so the prompt overhead is paid once per conversation.
