"use client";
import {useLayoutEffect,useRef,useState} from "react";
import {listLibraryPinTargets} from "@/lib/build/library-pin-resolution";
import {libraryDraftLabels} from "@/lib/build/library-draft";

type Target=ReturnType<typeof listLibraryPinTargets>[number];

export function LibraryPlanPicker() {
  const panel=useRef<HTMLDialogElement>(null);
  const [targets,setTargets]=useState<Target[]>([]);
  function current() {
    const root=panel.current?.closest<HTMLElement>("main[data-library-view=sources]");
    if(!root || location.pathname!=="/studio/library" || location.search!=="?dearbuild=plan") return [];
    return listLibraryPinTargets({root,routeTemplate:"/studio/library",view:"sources"})
      .filter(({button,rect})=>!button.disabled && rect.bottom>0 && rect.right>0 && rect.left<innerWidth && rect.top<innerHeight);
  }
  useLayoutEffect(()=>{
    const dialog=panel.current!;
    dialog.showModal();
    const update=()=>setTargets(current());
    update();
    const observer=new ResizeObserver(update);
    const root=dialog.closest("main");
    if(root) observer.observe(root);
    window.addEventListener("resize",update);
    window.addEventListener("scroll",update,true);
    return ()=>{
      observer.disconnect();
      window.removeEventListener("resize",update);
      window.removeEventListener("scroll",update,true);
      dialog.close();
    };
  },[]);
  function select(target:Target) {
    const all=current();
    const match=all.find(t=>t.key===target.key && t.button===target.button && t.version===target.version);
    if(!match || (["x","y","width","height"] as const).some(key=>
      Math.abs(match.rect[key]-target.rect[key])>1)) {
      setTargets(all);
      return;
    }
    location.replace("/dearbuild#plan-"+match.key);
  }
  return <dialog ref={panel} aria-labelledby="plan-target" onCancel={e=>{e.preventDefault();location.replace("/studio/library");}}
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-form-ink backdrop:bg-black/20">
    {targets.map(target=><button type="button" key={target.key} onClick={()=>select(target)}
      aria-label={"Pick "+libraryDraftLabels[target.key]}
      className="fixed rounded-lg border-2 border-form-accent bg-transparent ring-2 ring-white focus-visible:outline focus-visible:outline-4"
      style={{top:target.rect.top,left:target.rect.left,width:target.rect.width,height:target.rect.height}}/>)}
    <div className="absolute inset-x-3 bottom-4 mx-auto max-h-[45%] max-w-lg space-y-3 overflow-auto rounded-2xl bg-form-surface p-4 shadow-lg">
      <h2 id="plan-target" className="font-semibold">What would you like to change?</h2>
      <p className="text-sm">Pick an outlined control or the whole page. Describe the change in DearBuild. Nothing is saved or sent here.</p>
      <div className="flex flex-wrap gap-2 text-sm">
        {targets.map(target=><button key={target.key} type="button" className="rounded-xl bg-form-soft px-3 py-2"
          onClick={()=>select(target)}>{libraryDraftLabels[target.key]}</button>)}
        <a href="/dearbuild#plan-studio.library" className="rounded-xl bg-form-soft px-3 py-2">Whole page</a>
        <a href="/studio/library" className="px-3 py-2">Cancel</a>
      </div>
    </div>
  </dialog>;
}
