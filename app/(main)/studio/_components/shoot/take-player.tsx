import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { FormButton } from "@/components/form/button";
import type { Clip } from "./take-client";

export function TakePlayer({original, enhanced, useB, choose, shot, locked}:{
  original:Clip; enhanced?:Clip; useB:boolean; choose:(b:boolean)=>void; shot:number; locked:boolean;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const player = audio.current!;
    return () => { player.pause(); player.removeAttribute("src"); player.load(); };
  },[]);
  const [download,setDownload] = useState("");
  useEffect(() => {
    if (!enhanced) return;
    const url = URL.createObjectURL(enhanced.file);
    setDownload(url);
    return () => URL.revokeObjectURL(url);
  },[enhanced]);
  const current = useB && enhanced ? enhanced : original;
  useEffect(() => {
    const player = audio.current!;
    const url = URL.createObjectURL(current.file);
    const time = player.ended ? 0 : player.currentTime;
    const playing = !player.paused;
    player.src = url;
    player.currentTime = time;
    if (playing) void player.play().catch(()=>{});
    return () => URL.revokeObjectURL(url);
  },[current]);
  return <div className="space-y-2">
    {enhanced ? <div role="group" aria-label="Compare takes" className="flex gap-1 rounded-full bg-muted p-1">
      {[false,true].map(b=><FormButton key={String(b)} className="flex-1" size="sm" disabled={locked}
        variant={useB===b?"surface":"ghost"} aria-pressed={useB===b} onClick={()=>choose(b)}>
        {b?"B · Enhanced":"A · Original"}
      </FormButton>)}
    </div> : <p className="text-sm font-medium">Original</p>}
    <audio controls ref={audio} aria-label={useB?"Enhanced":"Original"} className="h-11 w-full min-w-0" />
    {enhanced && download && <a className="fm-link inline-flex items-center gap-1 text-sm" href={download} download={`shot-${shot}-enhanced.wav`}>
      <Download size={15} aria-hidden />Download enhanced audio</a>}
  </div>;
}
