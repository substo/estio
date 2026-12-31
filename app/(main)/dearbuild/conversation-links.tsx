"use client";
import {useState} from "react";
import {conversationLink,type Destination} from "@/lib/build/conversation-links";

export function ConversationLinks({source,id,view}:Destination){
  const [copy,setCopy]=useState<"copied"|"manual">();
  const here=conversationLink({source,id},view);
  const other=view==="work"?"chats":"work";
  const label=view==="work"?"work":"chat";
  const url=()=>new URL("/dearbuild"+here,window.location.origin).href;
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
    <a className="py-2 font-medium text-form-accent underline" href={conversationLink({source,id},other)}>
      {other==="work"?"View in Work":"View in Chats"}
    </a>
    <button type="button" className="py-2 text-form-accent underline" onClick={async()=>{
      try{await navigator.clipboard.writeText(url());setCopy("copied");}
      catch{setCopy("manual");}
    }}>Copy {label} link</button>
    {copy==="copied" && <span role="status">Link copied</span>}
    {copy==="manual" && <input aria-label="Private link" className="w-full rounded-lg bg-form-soft p-2" readOnly value={url()} onFocus={e=>e.currentTarget.select()}/>}
  </div>;
}
