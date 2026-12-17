import type { AgentSelection } from "./agent-policy";
import { BLOCK_LABELS, blocksToScript, scriptBlockSpan, type ScriptBlock } from "./script-blocks";

// Generated scripts can use single line breaks around cues. Walk the two
// documents in order, never search for an occurrence of the selected words.
function savedSpan(script: string, canonical: string, span: NonNullable<ReturnType<typeof scriptBlockSpan>>) {
  if (canonical === script) return span;
  let start = 0;
  for (let i = 0; i < span.start; i++) {
    if (/\s/.test(canonical[i])) continue;
    while (start < script.length && /\s/.test(script[start])) start++;
    if (canonical[i] !== script[start++]) return null;
  }
  while (start < script.length && /\s/.test(script[start])) start++;
  start -= span.text.length - span.text.trimStart().length;
  if (start < 0) return null;
  const end = start + span.text.length;
  if (script.slice(start, end) !== span.text ||
      script.slice(end).replace(/\s/g, "") !== canonical.slice(span.end).replace(/\s/g, "")) return null;
  return { start, end, text: span.text };
}

/** The authorized turn supplies draft.brief, draft.stages and selection.
 * Keep arbitrary script/brief text out of the owner's instruction (including
 * duration commands). Only propose a change to the checked, saved occurrence. */
export function scriptEditRequest(blocks: readonly ScriptBlock[], index: number, script: string, brief: string,
  range?: { from: number; to: number }) {
  const block = blocks[index];
  if (!block) return null;
  const span = scriptBlockSpan(blocks, block.id, range);
  const target = span && savedSpan(script, blocksToScript(blocks), span);
  if (!target) return null;
  const selection: AgentSelection = { stage: "Script", action: "rewrite", ...target };
  const label = `${BLOCK_LABELS[block.type]} ${index + 1}${range ? " · selection" : ""}`;
  const message = [
    `Suggest two different ways to improve ${range ? "the selected words in" : "all of"} this ${BLOCK_LABELS[block.type].toLowerCase()} (block ${index + 1} of ${blocks.length}).`,
    brief.trim() ? "Explain how each serves my saved brief, audience and goal." : "Explain how each fits the purpose of my current draft.",
    "Use the wording and flow around this exact selection.",
    target.end + 400 > 3500 && script.length > 3500 ? `Read the surrounding Script with read_stage at offset ${Math.max(0, target.start - 450)}.` : "",
    "Give the suggestions in your reply. Propose only the stronger replacement for the selected text. Keep the rest intact.",
    block.type === "visual" ? "Use one visual direction without brackets." : block.type === "heading" ? "Keep it on one line without heading marks." : "Match the speaker’s voice.",
  ].filter(Boolean).join(" ");
  return { selection, label, message };
}
