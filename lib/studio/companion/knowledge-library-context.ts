// Native receipts remain authoritative. This estimate budgets repeated visible
// input, with room for CLI framing and final output, before the next model round.
const roundOverhead = 6_000;
const outputReserve = 2_500;
const maxCalls = 7;
const units = (value: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(value)) / 3);

export function libraryContextBudget(unitTokens: number) {
  let fixed = 0;
  let carried = 0;
  let charged = 0;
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
      if (blocker || ++calls > maxCalls) return stop("This Library comparison used its model tool rounds before it finished.");
      carried += units(params);
      if (charged + fixed + carried + outputReserve > unitTokens) {
        return stop("The cumulative Library context leaves too little room for another model round.");
      }
    },
    after(result: Record<string, unknown>) {
      carried += units(result);
      const next = fixed + carried;
      // An unfinished comparison needs at least one further tool round to stage coverage.
      if (charged + (result.completionPending === true ? next : 2 * next) + outputReserve > unitTokens) {
        return stop("The complete tool result exceeds the cumulative Library context allowance.");
      }
      charged += next;
    },
    get blocker() { return blocker; },
  };
}
