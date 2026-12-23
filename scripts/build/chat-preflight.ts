import { lstatSync } from "node:fs";
import path from "node:path";
import { routeIds, routes, type Route } from "../../lib/build/chat-task";
import { buildId, preflightRequest, preflightResult, type PreflightRequest } from "../../lib/build/owner-chat-protocol";

export class PreflightError extends Error {}

function assertIdleDirectory(directory: string) {
  for (const name of ["active-chat.json", "pending-chat-finish.json"]) {
    if (lstatSync(path.join(directory, name), { throwIfNoEntry: false }))
      throw new PreflightError("The Mac has unfinished work. Recover the current run or receipt first.");
  }
}

function sameMembers(received: string[], expected: string[]) {
  return received.length === new Set(received).size && received.length === expected.length &&
    expected.every(id => received.includes(id));
}

// Take a snapshot only. Do not lock the running agent, publish a heartbeat,
// inspect prompts or reserve a turn. A later start still needs its own checks.
export async function checkRelay(
  expected: string, directory: string, chatModels: string[], taskModels: string[],
  catalog: { models: string[]; choices?: Route[]; astraInput?: boolean },
  version: () => Promise<unknown>,
  inspect: (input: PreflightRequest) => Promise<unknown>,
) {
  buildId.parse(expected);
  assertIdleDirectory(directory);
  const required = routeIds.filter(id => taskModels.includes(routes[id][0]));
  const expectedChat = catalog.astraInput ? [...chatModels, routes["astra-high"][0]] : chatModels;
  if (catalog.astraInput && !required.includes("astra-high"))
    throw new PreflightError("Astra input requires the high reasoning task route.");
  if (!required.length || !taskModels.every(m => required.some(id => routes[id][0] === m)) ||
      !chatModels.length || !chatModels.every(m => catalog.models.includes(m)) ||
      !sameMembers(catalog.choices ?? [], required))
    throw new PreflightError("T3 does not offer all configured models and reasoning levels. Check the Mac settings.");
  if (await version() !== expected) throw new PreflightError("The public version differs from the intended build.");
  const input = preflightRequest.parse({
    action: "preflight", taskProtocol: 2, planner: true, modelCheck: true, lateReceipt: true, completedRead: true,
    ...(catalog.astraInput ? {astraInput:true} : {}), routes: catalog.choices, models: catalog.models,
  });
  const result = preflightResult.parse(await inspect(input));
  if (!result.modelCheck)
    throw new PreflightError("The web build must support model checks before prompt release.");
  if (!result.lateReceipt)
    throw new PreflightError("The web build must support recovery of completed results after a disconnect.");
  if (!result.completedRead)
    throw new PreflightError("The web build must support a read of a completed task after heartbeat expiry.");
  if (result.buildId !== expected)
    throw new PreflightError("The private relay endpoint serves a different build.");
  if (!sameMembers(result.models, expectedChat) || !sameMembers(result.routes, required))
    throw new PreflightError("The server and Mac disagree on the available chat models or task routes.");
  if (result.queued || result.sending)
    throw new PreflightError(`Wait for the current work. Queued ${result.queued}, in progress ${result.sending}.`);
  assertIdleDirectory(directory);
  return result;
}
