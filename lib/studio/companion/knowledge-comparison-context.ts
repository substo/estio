// Native receipts remain authoritative. This estimate budgets repeated visible
// input, with room for CLI framing and final output, before the next model round.
const roundOverhead = 6_000;
const outputReserve = 2_500;
export const comparisonToolRoundLimit = 7;
const units = (value: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(value)) / 3);

export function comparisonContextBudget(unitTokens: number, kind: "Library" | "conversation") {
  let fixed = 0;
  let carried = 0;
  let charged = 0;
  let toolOutput = 0;
  let calls = 0;
  let blocker: string | undefined;

  function stop(message: string) {
    blocker ??= message;
    return { error: "knowledge_context_limit", message: blocker };
  }

  return {
    start(skill: string, prompt: string, inventory: unknown) {
      fixed = units(skill) + units(prompt) + units(inventory) + roundOverhead;
      charged = fixed;
      return 4 * fixed + outputReserve <= unitTokens;
    },
    before(params: unknown) {
      if (blocker || ++calls > comparisonToolRoundLimit) return stop(`This ${kind} comparison used its model tool rounds before it finished.`);
      const request = units(params);
      carried += request;
      // Scheduled comparisons may emit large batched arguments or staged changes.
      // Count them as estimated model output as well as future carried input.
      if (kind === "conversation") toolOutput += request;
      if (charged + fixed + carried + toolOutput + outputReserve > unitTokens) {
        return stop(`The cumulative ${kind} context leaves too little room for another model round.`);
      }
    },
    after(result: Record<string, unknown>) {
      carried += units(result);
      const next = fixed + carried;
      // An unfinished comparison needs at least one further tool round to stage coverage.
      if (charged + (result.completionPending === true ? next : 2 * next) + toolOutput + outputReserve > unitTokens) {
        return stop(`The complete tool result exceeds the cumulative ${kind} context allowance.`);
      }
      charged += next;
    },
    get blocker() { return blocker; },
  };
}
