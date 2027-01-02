import { takeDuration, voiceWave, type Enhancement, type RecordingSetup } from "@/lib/studio/voices/takes";
import { uploadRecordFile } from "./upload-client";

export type Clip = { file:File; id:string; stored?:boolean };
export type Preference = { model:Enhancement | undefined; auto:boolean };

export function preferences(setup:RecordingSetup):Preference {
  let saved:Partial<Preference> = {};
  try { saved = JSON.parse(localStorage.getItem(setup.preferenceKey) || "{}") ?? {}; } catch {}
  const wanted = saved.model ?? setup.finish;
  const model = setup.models.find(m => m === wanted) ?? setup.models[0];
  return {model, auto:typeof saved.auto === "boolean" ? saved.auto : setup.finish !== "original"};
}

export function takeClient(recordId:string, headers:Record<string,string>) {
  const uploads = new Map<string,Promise<string>>();
  const upload = async (clip:Clip) => {
    if (clip.stored) return;
    if (!uploads.has(clip.id)) {
      uploads.set(clip.id,uploadRecordFile(clip.file,{recordId,headers,voiceTake:true,uploadId:clip.id,onProgress:()=>{}})
        .catch(error=>{uploads.delete(clip.id); throw error;}));
    }
    await uploads.get(clip.id);
  };
  async function command(data:Record<string,string>, signal:AbortSignal) {
    signal.throwIfAborted();
    const response = await fetch("/api/studio/voices/take", {
      method:"POST", headers:{...headers,"Content-Type":"application/json"},
      body:JSON.stringify({recordId,...data}), signal:AbortSignal.any([signal,AbortSignal.timeout(45_000)]),
    });
    if (!response.ok) throw Error((await response.json()).error || "Could not read the take.");
    return response;
  }
  async function stored(response:Response):Promise<Clip> {
    const id = response.headers.get("X-Upload");
    if (!id) throw Error("Missing audio.");
    const bytes = await response.arrayBuffer();
    takeDuration(new Uint8Array(bytes));
    return {id,stored:true,file:new File([bytes],"Narration take.wav",{type:"audio/wav"})};
  }
  async function local(clip:Clip, model:"restore"|"level", signal:AbortSignal, status:(s:string)=>void) {
    await upload(clip);
    const {jobId} = await (await command({action:"start",sourceId:clip.id,model},signal)).json();
    const started = Date.now();
    status("Waiting for your Mac…");
    while (Date.now()-started < 75*60_000) {
      await new Promise(resolve => setTimeout(resolve,Date.now()-started < 30_000 ? 2000 : 5000));
      const response = await command({action:"poll",jobId},signal);
      if (response.headers.get("X-Upload")) {
        const output = await stored(response);
        if (output.file.size !== clip.file.size) throw Error("The audio length changed. Use the original.");
        return output;
      }
      const {status:state} = await response.json();
      status(state === "running" ? "Enhancing on your Mac…" : "Waiting for your Mac…");
    }
    throw Error("The Mac did not finish. Retry or use the original.");
  }
  async function paid(clip:Clip) {
    const response = await fetch("/api/studio/voices/enhance", {method:"POST",body:clip.file,signal:AbortSignal.timeout(100_000),
      headers:{...headers,"Content-Type":"audio/wav","X-Record":recordId,"X-Attempt":clip.id,"X-Confirm-Isolation":"elevenlabs-paid"}});
    if (!response.ok) throw Error((await response.json()).error || "Check ElevenLabs usage before retrying.");
    const file = await voiceWave(await response.blob());
    if (Math.abs(file.size-clip.file.size) > 9600) throw Error("The audio length changed. Check ElevenLabs usage.");
    return {file,id:crypto.randomUUID()};
  }
  return {upload,local,paid,read:async (uploadId:string,signal:AbortSignal) => stored(await command({action:"read",uploadId},signal))};
}
