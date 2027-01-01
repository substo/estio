import {externalId,launchId,workLink} from "./thread-identity";

// A chat UUID and an external T3 UUID can be identical. Never resolve a
// missing ID in the other collection, even when the owner can read both.
export type Conversation = {source:"chat"|"t3";id:string};
export type Destination = Conversation & {view:"work"|"chats"};
export function conversationLink({source,id}:Conversation,view:Destination["view"]) {
  externalId.parse(id);
  if(source==="t3") return view==="work"?workLink(id):"#!chats/t3/"+id;
  if(launchId.safeParse(id).success) throw Error("Invalid chat ID");
  return (view==="work"?"#!work/chat/":"#!chats/")+id;
}
export function destination(hash:string):Destination|undefined {
  const match=/^#!(work|chats)\/(?:(t3|chat)\/)?([^/]+)$/.exec(hash);
  if(!match) return;
  const id=externalId.safeParse(match[3].replace(/^mcp%3[aA]launch%3[aA]/,"mcp:launch:")).data;
  if(!id) return;
  if(match[1]==="work" && !match[2]) return {view:"work",source:"t3",id};
  if(match[1]==="chats" && match[2]==="t3") return {view:"chats",source:"t3",id};
  if(launchId.safeParse(id).success) return;
  if(match[1]==="work" && match[2]==="chat") return {view:"work",source:"chat",id};
  if(match[1]==="chats" && !match[2]) return {view:"chats",source:"chat",id};
}
export function pastedDestination(input:string,origin:string){
  const value=input.trim();
  if(value.startsWith("#")) return destination(value);
  try{
    const url=new URL(value,origin);
    if(url.origin===origin && url.pathname==="/dearbuild" && !url.search && !url.username && !url.password)
      return destination(url.hash);
  }catch{ /* Plain text stays a search. */ }
}
