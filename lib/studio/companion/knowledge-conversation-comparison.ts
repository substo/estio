import { knowledgeAgentTools, knowledgeAgentWriteTools, type KnowledgeAgentTool } from "../knowledge-agent/tools";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const searchDefault = 3;
const searchMax = 4;
// These are serialized UTF-8 bytes. Native token usage is checked separately.
const receiptReserve = 2_500;
const callOverhead = 64;
const minimumResultBytes = 256;

export const conversationComparisonGuide = `Call read_thread first. Follow its nextCursor in order until the last page. Keep all source part IDs for complete_intake.
Group durable claims by subject. Search each group with a short query. Search returns ${searchDefault} leads by default and at most ${searchMax} per page. Follow nextCursor with the same arguments when you need more hits. Try distinct terms when the first results miss.
Use list_outline for placement. The default depth is 1. Page or narrow to a relevant branch as needed. An outline entry with no parent ID is the page root or its direct child. When an entry has nameSuffix, its full name is the page namePrefix followed by that suffix. Search hits give previews. Use read_section with the full level for Statements you compare or target. A previouslyShown entry refers to the same evidence already sent in this run.
Use runBudgetRemaining.readBytes to plan further reads. Keep searches small. If a first search page exceeds the allowance, retry the same query with a smaller limit. A full required passage must fit. If required evidence still cannot fit, stop and report the limit.
Use runBudgetRemaining.writeBytes to plan the full proposal requests, including reading levels and quotes. Stage each group after comparing its evidence so searches for other groups cannot spend its proposal space. Allow for these bytes before sending each proposal. Correct a validation error with the same requestKey. Keep all required evidence and reading levels.
Stage only supported changes. Use exact source quotes and include all source part IDs and accepted proposal receipts in complete_intake. Use one skipReason when the same reason applies to all uncovered parts.`;

type Result = Record<string, unknown>;
type Dispatch = (tool: KnowledgeAgentTool, input: unknown) => Promise<Result>;

function items(value: unknown): Result[] {
  return Array.isArray(value) ? value : [];
}

function select(item: Result, keys: string[]) {
  return Object.fromEntries(keys.filter(key => item[key] != null).map(key => [key, item[key]]));
}

function compactOutlineNames(page: Result) {
  const entries = items(page.items);
  const named = entries.filter((entry): entry is Result & { name: string } =>
    typeof entry.name === "string" && entry.id !== page.rootId);
  if (named.length < 2) return page;
  // Common display text can be restored exactly. Keep IDs, hierarchy and versions.
  const first = named[0].name;
  let end = first.length;
  for (const { name } of named.slice(1)) {
    let index = 0;
    while (index < end && first[index] === name[index]) index++;
    end = index;
  }
  const split = first.lastIndexOf(" ", end - 1) + 1;
  if (split < 24) return page;
  const namePrefix = first.slice(0, split);
  return { ...page, namePrefix, items: entries.map(entry => {
    if (entry.id === page.rootId || typeof entry.name !== "string") return entry;
    const { name, ...metadata } = entry;
    return { ...metadata, nameSuffix: name.slice(split) };
  }) };
}

export function conversationComparison(available: number, timeLeft: () => number, canRecollect = false) {
  let remaining = available;
  // Reserve multiple requests and acknowledgments. Smaller leases retain their
  // read space. Actual admitted writes draw down this reserve.
  let writeReserve = canRecollect ? Math.max(4_000, Math.min(9_000, Math.floor(available / 8))) : 4_000;
  let threadCursor: string | undefined;
  let threadComplete = false;
  let completed = false;
  const sourceParts = new Set<string>();
  const fullSections = new Map<string, number>();
  const proposals = new Map<string, string[]>();
  const shown = new Map<string, string>();
  const blocked = new Map<string, string>();

  // Budget the exact part IDs received so far and leave room for receipts and final status.
  const reserve = () => receiptReserve + bytes([...sourceParts]) + bytes([...proposals.keys()]);
  const allowance = () => ({
    contextBytes: Math.max(0, remaining), readBytes: Math.max(0, remaining - reserve() - writeReserve),
    writeBytes: Math.max(0, remaining - reserve()),
    timeMs: Math.max(0, Math.floor(timeLeft())), paidMicros: 0,
  });

  // One MCP content text is visible to the model. The JSON-RPC envelope only escapes
  // that text for transport. Charge the content, budget suffix and per-call framing.
  const respond = (result: Result) => {
    const budget = allowance();
    remaining -= bytes({ ...result, runBudgetRemaining: budget }) + callOverhead;
    return { ...result, runBudgetRemaining: allowance() };
  };

  function budgetError(key: string, tool: KnowledgeAgentTool, required: number, usable: number, smallerSearch: boolean) {
    const recovery = smallerSearch ? " Retry the same search with a smaller limit." : "";
    const message = `The complete ${tool} needs ${required} context bytes. This run can use ${Math.max(0, usable)} bytes for this call.${recovery}`;
    blocked.set(key, message);
    return respond({ error: "knowledge_context_limit", message });
  }

  return {
    chargePrompt(prompt: string) {
      remaining -= Buffer.byteLength(prompt);
      return allowance().readBytes >= minimumResultBytes;
    },
    get blocker() { return blocked.values().next().value as string | undefined; },
    async invoke(tool: KnowledgeAgentTool, input: unknown, dispatch: Dispatch): Promise<Result> {
      // Once staged, the handler commits only after validating provider usage.
      if (completed) return { error: "intake_already_staged" };
      const writing = knowledgeAgentWriteTools.has(tool);
      const requestBytes = bytes(input) + callOverhead;
      remaining -= requestBytes;
      if (!threadComplete && tool !== "read_thread") {
        return respond({ error: "incomplete_coverage", message: "Call read_thread first. Follow its nextCursor through the last page, then retry this call." });
      }
      if (tool === "read_thread" && (threadComplete || knowledgeAgentTools.read_thread.input.parse(input).cursor !== threadCursor)) {
        return respond({ error: "incomplete_coverage", message: "Use the next unread conversation cursor in order." });
      }

      if (tool === "complete_intake") {
        const receipt = knowledgeAgentTools.complete_intake.input.parse(input);
        const unread = [...blocked].find(([operation]) => operation !== tool);
        if (unread) return respond({ error: "knowledge_context_limit", message: unread[1] });
        if (new Set(receipt.processedPartIds).size !== receipt.processedPartIds.length ||
            receipt.processedPartIds.length !== sourceParts.size || receipt.processedPartIds.some(id => !sourceParts.has(id))) {
          return respond({ error: "incomplete_coverage", message: "List each delivered source part exactly once." });
        }
        if (new Set(receipt.proposalIds).size !== receipt.proposalIds.length || receipt.proposalIds.some(id => !proposals.has(id))) {
          return respond({ error: "incomplete_coverage", message: "Use only distinct proposal receipts returned in this run." });
        }
        const skipped = Object.keys(receipt.skipReasons ?? {});
        const cited = new Set(receipt.proposalIds.flatMap(id => proposals.get(id) ?? []));
        if (skipped.some(id => !sourceParts.has(id)) ||
            (!receipt.skipReason && receipt.processedPartIds.some(id => !cited.has(id) && !skipped.includes(id)))) {
          return respond({ error: "incomplete_coverage", message: "Give a skip reason for each uncited part. Use only delivered part IDs." });
        }
      }
      const proposal = tool === "link" ? knowledgeAgentTools.link.input.parse(input)
        : tool === "propose_change" ? knowledgeAgentTools.propose_change.input.parse(input) : undefined;
      if (proposal) {
        if (proposal.targetIds?.some(id => !fullSections.has(id) || fullSections.get(id) !== proposal.baseVersions?.[id])) {
          return respond({ error: "stale_revision", message: "Read the full current Statement for every target and use the delivered revision." });
        }
      }

      const search = tool === "search_knowledge" ? knowledgeAgentTools.search_knowledge.input.parse(input) : undefined;
      const limit = search ? Math.min(search.limit ?? searchDefault, searchMax) : undefined;
      const outline = tool === "list_outline" ? knowledgeAgentTools.list_outline.input.parse(input) : undefined;
      const section = tool === "read_section" ? knowledgeAgentTools.read_section.input.parse(input) : undefined;
      const level = section?.level ?? "full";
      const full = section && level === "full";
      const deviceInput = search ? { ...search, limit } : outline ? { ...outline, depth: outline.depth ?? 1 } : input;
      const { limit: _limit, ...searchScope } = search ?? {};
      const key = tool === "complete_intake" ? tool
        : tool + (proposal ? proposal.requestKey : JSON.stringify(search ? searchScope : section ? { ...section, level } : deviceInput));
      const smallerSearch = Boolean(search && !search.cursor && limit && limit > 1);
      const usable = remaining - (tool === "complete_intake" ? 0 : reserve() + (writing ? 0 : writeReserve));
      if (usable < minimumResultBytes) return budgetError(key, tool, minimumResultBytes, usable, smallerSearch);

      // Every read, including a repeat, reaches the device authorization and revision fences.
      const result = await dispatch(tool, deviceInput);
      if (result.error) {
        if (result.error === "knowledge_context_limit" || writing && result.error === "budget_exhausted") {
          blocked.set(key, String(result.message));
        }
        return respond(result);
      }
      const observed = new Map<string, string>();
      const show = (item: Result, kind: string, reference: Result) => {
        const id = kind + JSON.stringify(reference);
        const serialized = JSON.stringify(item);
        if (shown.get(id) === serialized) return { ...reference, previouslyShown: true };
        observed.set(id, serialized);
        return item;
      };

      let content = result;
      if (search) {
        content = {
          ...select(result, ["hasMore", "nextCursor", "coverage", "mode", "eligibleCount"]), pageSize: limit,
          items: items(result.items).map(hit => {
            const path = items(hit.path);
            const excerpt = typeof hit.snippet === "string" ? Array.from(hit.snippet) : [];
            const snippet = excerpt.length > 120 ? excerpt.slice(0, 120).join("") + "…" : hit.snippet;
            const reference = select(hit, ["id", "revision", "asOf"]);
            return show({ ...reference, ...select(hit, ["topicId", "validFrom"]),
              topicName: path.at(-1)?.name, snippet }, tool, reference);
          }),
        };
      } else if (outline) {
        content = compactOutlineNames({
          ...select(result, ["rootId", "path", "approvedCount", "topicCount", "categories", "hasMore", "nextCursor", "coverage"]),
          items: items(result.items).map(topic => show({
            ...select(topic, ["id", "name", "version", "directCount"]),
            parentId: topic.parent_id === result.rootId ? undefined : topic.parent_id,
          }, tool, select(topic, ["id", "version"]))),
        });
      } else if (section) {
        content = show(result, tool, { id: section.id, revision: result.revision, asOf: section.asOf, level });
      } else if (tool === "read_thread") {
        // Part IDs anchor exact, unmodified text. The cursor already gives its order.
        content = {
          ...select(result, ["hasMore", "nextCursor", "coverage", ...(threadCursor ? [] : ["readHead", "earlierProposals"])]),
          parts: items(result.parts).map(part => select(part, ["partId", "text"])),
        };
      } else if (proposal && typeof result.proposalId === "string") {
        // Affected IDs repeat the request. The server receipt is all completion needs.
        content = { proposalId: result.proposalId };
      }

      const deliveredParts = tool === "read_thread" ? items(content.parts).map(part => part.partId as string) : [];
      const required = bytes({ ...content, runBudgetRemaining: allowance() }) + callOverhead;
      const coverageBytes = deliveredParts.length ? bytes([...sourceParts, ...deliveredParts]) - bytes([...sourceParts]) : 0;
      const proposalBytes = proposal && typeof result.proposalId === "string" && !proposals.has(result.proposalId)
        ? bytes([result.proposalId]) - 1 : 0;
      if (required + coverageBytes + proposalBytes > usable) {
        return budgetError(key, tool, required + coverageBytes + proposalBytes, usable, smallerSearch);
      }

      // A server-side read may already have returned successfully. Only delivered
      // results can satisfy the companion's evidence and coverage checks.
      for (const [id, value] of observed) shown.set(id, value);
      blocked.delete(key);
      if (tool === "read_thread") {
        for (const id of deliveredParts) sourceParts.add(id);
        threadCursor = typeof content.nextCursor === "string" ? content.nextCursor : undefined;
        threadComplete = !threadCursor && (content.coverage === "complete" || content.hasMore === false);
      }
      if (full && !section.asOf && typeof result.text === "string" && typeof result.revision === "number") fullSections.set(section.id, result.revision);
      if (proposal && typeof result.proposalId === "string") {
        proposals.set(result.proposalId, proposal.evidenceRefs.flatMap(ref => "chunkId" in ref ? [ref.chunkId] : []));
      }
      if (tool === "complete_intake" && result.completionPending === true) completed = true;
      if (writing && tool !== "complete_intake") writeReserve = Math.max(0, writeReserve - requestBytes - required);
      return respond(content);
    },
  };
}
