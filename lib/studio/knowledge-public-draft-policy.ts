import type { KnowledgeLens } from "./knowledge-base-policy";

export interface PublicPageTakeaway {
  id: string;
  lens: KnowledgeLens;
  statement: string;
  topic: string;
  ownerQuote: string | null;
}

function copy(value: string) {
  return value.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+|\[redacted\]/gi, "").replace(/\s+/g, " ").trim().slice(0, 420);
}

/** Builds an editable starting point from approved, current statements. */
export function buildPublicPageDraft(subject: string, takeaways: PublicPageTakeaway[]) {
  const relevant = takeaways.filter(item => !["Decisions", "Progress and changes", "Open items"].includes(item.topic));
  const used = new Set<string>();
  const select = (items: PublicPageTakeaway[], limit: number, quote = false) => {
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const item of items) {
      const phrase = copy(quote ? item.ownerQuote ?? "" : item.statement);
      if (!phrase || seen.has(phrase)) continue;
      used.add(item.id);
      lines.push(phrase);
      seen.add(phrase);
      if (lines.length === limit) break;
    }
    return lines;
  };
  const problem = select(relevant.filter(item => item.lens === "problem"), 1);
  const methods = relevant.filter(item => item.lens === "how_to");
  const steps = select([...methods, ...relevant.filter(item => item.lens === "feature")], 5);
  const wording = select(relevant.filter(item => item.lens === "positioning"), 2, true);
  const benefits = [...new Set([...wording, ...select(relevant.filter(item => ["offer", "result", "positioning"].includes(item.lens) &&
    !used.has(item.id)), 3 - wording.length)])];
  const faq = [
    ["Who is it for?", select(relevant.filter(item => item.lens === "audience"), 1)[0]],
    ["What does it do?", select(relevant.filter(item => item.lens === "feature"), 1)[0]],
    ["How do I get started?", steps[0]],
    ["What does it cost?", select(relevant.filter(item => item.lens === "pricing"), 1)[0]],
  ];
  return {
    content: [
      "# " + copy(subject),
      "## The problem\n\n" + (problem[0] ?? "_Add an approved takeaway about the problem._"),
      "## How it works\n\n" + (steps.map((step, index) => `${index + 1}. ${step}`).join("\n") ||
        "_Add approved takeaways about the workflow._") + (steps.length > 0 && steps.length < 3 ? "\n\n_Add more approved steps to complete the walkthrough._" : ""),
      "## Benefits\n\n" + (benefits.map(benefit => "- " + benefit).join("\n") || "_Add approved takeaways about the benefits._"),
      "## FAQ\n\n" + (faq.filter(([, answer]) => answer).map(([question, answer]) => `**${question}**\n\n${answer}`).join("\n\n") ||
        "_Add a question and answer supported by approved takeaways._"),
    ].join("\n\n"),
    takeawayIds: [...used],
  };
}
