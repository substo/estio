import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { lstatSync, unlinkSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { chatRelayRequest, type RelayRequest } from "../../lib/build/owner-chat-protocol";
import { readPrivateJson, writePrivateJson } from "../../lib/build/worker-storage";

type Finish = Extract<RelayRequest, {action:"finish"}>;
const envelope = z.object({
  nonce: z.string().length(16), tag:z.string().length(24), data:z.string().min(1).max(400_000)
}).strict();

// Keep the original finish format and key. A different purpose separates
// the active run checkpoint from a confirmed answer waiting for delivery.
export function privateRecord(file:string, project:string, secret:string, purpose:string) {
  const key = Buffer.from(hkdfSync("sha256", Buffer.from(secret,"hex"), project, purpose,32));
  const pending = () => lstatSync(file,{throwIfNoEntry:false});
  return {
    save(value:unknown) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm",key,nonce);
      const data = Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);
      writePrivateJson(file,{nonce:nonce.toString("base64"),tag:cipher.getAuthTag().toString("base64"),
        data:data.toString("base64")},"replace");
    },
    read(): unknown {
      if (!pending()) return;
      const {nonce,tag,data} = envelope.parse(readPrivateJson(file));
      const cipher = createDecipheriv("aes-256-gcm",key,Buffer.from(nonce,"base64"));
      cipher.setAuthTag(Buffer.from(tag,"base64"));
      const text = Buffer.concat([cipher.update(Buffer.from(data,"base64")),cipher.final()]);
      return JSON.parse(text.toString());
    },
    clear() { if (pending()) unlinkSync(file); }
  };
}

export function chatReceipt(directory:string, project:string, secret:string) {
  const file = path.join(directory, "pending-chat-finish.json");
  const record=privateRecord(file,project,secret,"DearBuild chat finish v1");
  return {
    save(finish:Finish) {
      if (lstatSync(file,{throwIfNoEntry:false})) throw Error("Outstanding DearBuild acknowledgement");
      record.save({at:Date.now(),finish});
    },
    read(): Finish | undefined {
      const value=record.read();
      if(value===undefined) return;
      const {at,finish} = z.object({at:z.number().int(),finish:chatRelayRequest}).strict().parse(value);
      if (finish.action !== "finish" || at > Date.now()) throw Error("Invalid DearBuild acknowledgement");
      if (Date.now() - at >= 15 * 60_000) {
        // Do not advance unattended work after the uncertainty window.
        unlinkSync(file);
        throw Error("Expired DearBuild acknowledgement. Check the conversation.");
      }
      return finish;
    },
    clear() { unlinkSync(file); }
  };
}
