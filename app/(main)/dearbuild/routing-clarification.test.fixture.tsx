import { FormScope } from "@/components/form";
import type { RoutingPreviewRequest } from "@/lib/build/routing-owner-preview-api";
import { BuildRequestError, DearBuildAccess } from "./access-boundary";
import { useProductMemory } from "./product-memory";
import type { RoutingClarificationAdapter } from "./review-note-delivery";
import { SavedComments } from "./saved-comments";

type Call = { instance: number; request: RoutingPreviewRequest; answer?: { choice: string }; approval?: { action: "confirm-reference"; confirmation: string } };
declare global {
  interface Window {
    routingFixture: {
      calls: Call[];
      reply: (index: number, value: unknown, status?: number) => void;
    };
  }
}

function install(): RoutingClarificationAdapter {
  const calls: Call[] = [];
  const replies: ((value: unknown, status?: number) => void)[] = [];
  let next = 0;
  window.routingFixture = { calls, reply: (index, value, status) => replies[index](value, status) };
  return () => {
    const instance = next++;
    const request = (call: Omit<Call, "instance">) => new Promise<unknown>((resolve, reject) => {
      calls.push({ instance, ...call });
      replies.push((value, status) => status ? reject(new BuildRequestError(status, "Private failure")) : resolve(value));
    });
    return {
      confirm: (input, approval) => request({ request: input, approval }),
      compare: input => request({ request: input }),
      choose: (input, answer) => request({ request: input, answer }),
    };
  };
}

function Owner({ clarification }: { clarification: RoutingClarificationAdapter }) {
  const unexpected = (): never => { throw new Error("Unexpected action"); };
  const memory = useProductMemory(unexpected, unexpected, { open: unexpected, requireReview: unexpected, reviews: new Set() });
  return <FormScope frame><SavedComments session={memory} clarification={clarification} /></FormScope>;
}

export function RoutingClarificationFixture() {
  return <DearBuildAccess current="Workspace"><Owner clarification={install()} /></DearBuildAccess>;
}
