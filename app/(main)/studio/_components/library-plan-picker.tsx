"use client";
import {useLayoutEffect,useRef,useState} from "react";
import {listLibraryPinTargets} from "@/lib/build/library-pin-resolution";
import {libraryAreas,libraryDraftLabels} from "@/lib/build/library-draft";

type Target=ReturnType<typeof listLibraryPinTargets>[number];

export function LibraryPlanPicker() {
  const [areaMode, setAreaMode] = useState(false);
  const areaTrigger = useRef<HTMLButtonElement>(null);
  const firstArea = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (areaMode) firstArea.current?.focus();
    else areaTrigger.current?.focus();
  }, [areaMode]);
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
  return <dialog ref={panel} aria-labelledby="plan-target" onCancel={e=>{
    e.preventDefault();
    if (areaMode) setAreaMode(false);
    else location.replace("/studio/library");
  }}
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-form-ink backdrop:bg-black/20">
    {areaMode ? <div className="grid h-full grid-cols-3 grid-rows-3">
      <h2 id="plan-target" className="sr-only">Pick an area of the visible Library</h2>
      {Object.entries(libraryAreas).map(([key,label],index) =>
        <button key={key} type="button" ref={index===0 ? firstArea : undefined} aria-label={label}
          className="border border-white/90 bg-transparent hover:bg-blue-500/20 focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-form-accent"
          onClick={()=>{
            if(location.pathname==="/studio/library" && location.search==="?dearbuild=plan" &&
              panel.current?.closest("main[data-library-view=sources]"))
              location.replace("/dearbuild#plan-"+key);
          }}>
          <span className="inline-block max-w-full rounded-xl bg-form-surface px-2 py-1 text-xs">{label.replace(" of the visible Library","")}</span>
        </button>
      )}
      <button type="button" className="absolute inset-x-1/4 bottom-3 rounded-xl bg-form-surface p-3 text-sm shadow-lg"
        onClick={()=>setAreaMode(false)}>Back to controls</button>
    </div> : <>
    {targets.map(target=><button type="button" key={target.key} onClick={()=>select(target)}
      aria-label={"Pick "+libraryDraftLabels[target.key]}
      className="fixed rounded-lg border-2 border-form-accent bg-transparent ring-2 ring-white focus-visible:outline focus-visible:outline-4"
      style={{top:target.rect.top,left:target.rect.left,width:target.rect.width,height:target.rect.height}}/>)}
    <div className="absolute inset-x-3 bottom-4 mx-auto max-h-[45%] max-w-lg space-y-3 overflow-auto rounded-2xl bg-form-surface p-4 shadow-lg">
      <h2 id="plan-target" className="font-semibold">What would you like to change?</h2>
      <p className="text-sm">Pick a control, an area or the whole page. Describe the change in DearBuild. Nothing is saved or sent here.</p>
      <div className="flex flex-wrap gap-2 text-sm">
        {targets.map(target=><button key={target.key} type="button" className="rounded-xl bg-form-soft px-3 py-2"
          onClick={()=>select(target)}>{libraryDraftLabels[target.key]}</button>)}
        <button ref={areaTrigger} type="button" className="rounded-xl bg-form-soft px-3 py-2"
          onClick={()=>setAreaMode(true)}>Pick an area</button>
        <a href="/dearbuild#plan-studio.library" className="rounded-xl bg-form-soft px-3 py-2">Whole page</a>
        <a href="/studio/library" className="px-3 py-2">Cancel</a>
      </div>
    </div>
    </>}
  </dialog>;
}
