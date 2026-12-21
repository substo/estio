import { z } from "zod";
import { chatAnswer, chatAnswerLimit } from "../../lib/build/owner-chat-api";

const message = z.object({
  type:z.string(), runId:z.string().nullable(), position:z.number().int().nonnegative(),
  sourceThreadId:z.string().min(1), status:z.string(), visibility:z.string(),
  text:z.string().nullable(), textTruncated:z.boolean(),
  nextTextOffset:z.number().int().positive().nullish(),
  itemId:z.string().min(1).max(500).optional(), updatedAt:z.string().optional(),
});
type Cursor = {itemId:string; textOffset:number};

// A completed plan can follow an assistant progress message. Read only the
// newest local answer of the acknowledged run, even if it exceeds one page.
export async function completedText(thread:string, run:string, items:unknown[],
  read:(cursor:Cursor)=>Promise<unknown[]>) {
  const candidates = z.array(message).parse(items).filter(m =>
    (m.type==="assistant_message" || m.type==="proposed_plan") && m.runId===run &&
    m.visibility==="local" && m.sourceThreadId===thread).sort((a,b)=>b.position-a.position);
  const first=candidates[0];
  if (!first || first.position===candidates[1]?.position || first.status!=="completed" || !first.text)
    throw Error("Missing final DearBuild result");
  let page=first, text=first.text;
  for (let count=1; page.textTruncated; count++) {
    if (!first.itemId || !first.updatedAt || count>=4 || text.length>=chatAnswerLimit ||
        page.nextTextOffset!==text.length) throw Error("Invalid DearBuild text cursor");
    const [next]=z.tuple([message]).parse(await read({itemId:first.itemId,textOffset:page.nextTextOffset}));
    if (next.itemId!==first.itemId || next.position!==first.position || next.updatedAt!==first.updatedAt ||
        next.type!==first.type || next.runId!==run || next.sourceThreadId!==thread ||
        next.status!=="completed" || next.visibility!=="local" || !next.text)
      throw Error("DearBuild result changed");
    text+=next.text;
    page=next;
  }
  if (page.nextTextOffset!=null) throw Error("Incomplete DearBuild result");
  return chatAnswer.parse(text);
}
