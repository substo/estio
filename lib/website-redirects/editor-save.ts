import type { Prisma } from "@prisma/client";
import { editorUrlChange } from "./editor-path";
import { redirectSource, RedirectValidationError } from "./policy";
import { mutateWebsiteRedirect, type RedirectActor } from "./service";

type ContentAddress = { slug: string; published: boolean };

export async function saveEditorRedirect(
  tx: Prisma.TransactionClient,
  actor: RedirectActor,
  kind: "page" | "post",
  previous: ContentAddress | null,
  next: ContentAddress,
  consent: FormDataEntryValue | null,
) {
  if (consent === null) return;
  const change = editorUrlChange(kind, actor.realm, previous, next);
  if (!change || change.consent !== consent) {
    throw new RedirectValidationError("The published address changed. Reload the editor and review both paths before creating a redirect.");
  }
  if (change.destination !== "/" && !redirectSource(change.destination, actor.realm)) {
    throw new RedirectValidationError("Choose an unreserved public address before creating a redirect.");
  }
  try {
    await mutateWebsiteRedirect(tx, actor, {
      kind: "save",
      rule: { source: change.source, destination: change.destination, status: 301, enabled: true },
    });
  } catch (error) {
    if (error instanceof RedirectValidationError) {
      throw new RedirectValidationError(`${error.message} Review Website settings → Redirects, or clear the redirect checkbox to save the address change alone.`);
    }
    throw error;
  }
}
