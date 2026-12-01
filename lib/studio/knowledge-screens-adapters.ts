import "server-only";

type RequestSynthesis = (locationId: string, requestId: string, topicId: string) => Promise<unknown>;

// The screen is also usable in deployments that only have the Knowledge foundation.
export const knowledgeSynthesis: { request?: RequestSynthesis } = {};
