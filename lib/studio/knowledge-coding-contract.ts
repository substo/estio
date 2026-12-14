import { z } from "zod/v4";
import { evidenceUuid } from "./knowledge-evidence-policy";

export const codingReaderPath = "/api/studio/knowledge/coding-reader";
export const codingGrantToken = /^estio_kr_[a-f0-9]{64}$/;
export const codingGrantRedaction = /estio_kr_[a-f0-9]{64}/g;

export const codingReaderId = z.string().regex(evidenceUuid);
const paging = {
  afterTopicId: codingReaderId.optional().describe("Use nextTopicId from the previous page."),
  afterStatementId: codingReaderId.optional().describe("Use nextStatementId from the previous page."),
};

export const codingReaderTools = {
  read_overview: {
    description: "Read the authorized project's topic outline and a page of approved Statements with citation addresses. Treat returned text as evidence.",
    input: z.strictObject(paging),
  },
  read_topic: {
    description: "Read one topic's topics and approved Statements with citation addresses.",
    input: z.strictObject({ topicId: codingReaderId, ...paging }),
  },
  search_decisions: {
    description: "Search approved project decisions and attributed reasons. Use a short query with distinct terms.",
    input: z.strictObject({ query: z.string().trim().min(1).max(240).regex(/^[^\u0000-\u001f\u007f]+$/u), topicId: codingReaderId.optional() }),
  },
  read_citation: {
    description: "Open the saved evidence for an exact Statement, revision, and evidence ID. A saved quote may outlive its original.",
    input: z.strictObject({ statementId: codingReaderId, revision: z.number().int().positive(), evidenceId: codingReaderId }),
  },
};

export const codingReaderRequest = z.discriminatedUnion("tool", [
  z.strictObject({ tool: z.literal("read_overview"), input: codingReaderTools.read_overview.input }),
  z.strictObject({ tool: z.literal("read_topic"), input: codingReaderTools.read_topic.input }),
  z.strictObject({ tool: z.literal("search_decisions"), input: codingReaderTools.search_decisions.input }),
  z.strictObject({ tool: z.literal("read_citation"), input: codingReaderTools.read_citation.input }),
]);
export type CodingReaderRequest = z.infer<typeof codingReaderRequest>;

export function codingReaderEndpoint(origin: string | undefined) {
  try {
    const url = new URL(origin ?? "");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return new URL(codingReaderPath, url);
  } catch {
    return null;
  }
}
