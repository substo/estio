import { subjectConflict, type TalkSubject } from "@/lib/build/talk-subject";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { BuildRequestError } from "./access-boundary";

type Edition = TalkSubject["app"];
export const editionName: Record<Edition, string> = { estio: "Estio", substo: "Substo" };

export type TalkSelection = {
  id: string;
  revision: number;
  name: string;
  kind: "feature" | "process";
  availableIn: Edition | "both";
  edition?: Edition;
};

export type SubjectNode = Pick<WorkspaceNode, "id" | "revision"> & {
  spec: Pick<WorkspaceNode["spec"], "name" | "app" | "kind"> & { primaryArea?: string };
};

// The public projection only gives a primary area to a confirmed record.
export function selectTalkSubject(node: SubjectNode | undefined, filter?: Edition): TalkSelection | undefined {
  if (!node) return;
  const { kind, app, name } = node.spec;
  if ((kind !== "feature" && kind !== "process") || !node.spec.primaryArea) return;
  if (app !== "both" && app !== "estio" && app !== "substo") return;
  if (filter && app !== "both" && app !== filter) return;
  return { id: node.id, revision: node.revision, name, kind, availableIn: app, edition: app === "both" ? filter : app };
}

export function selectionIsCurrent(selection: TalkSelection, nodes: ReadonlyMap<string, WorkspaceNode>) {
  const current = selectTalkSubject(nodes.get(selection.id), selection.edition);
  return current?.revision === selection.revision && current.name === selection.name &&
    current.kind === selection.kind && current.availableIn === selection.availableIn && current.edition === selection.edition;
}

export const reviewSubjectText = "Review the current Product record and select an edition before starting a new conversation.";

export function isSubjectConflict(error: unknown) {
  return error instanceof BuildRequestError && error.status === 409 && error.message === subjectConflict;
}
