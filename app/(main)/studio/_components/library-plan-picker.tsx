"use client";
import {useLayoutEffect,useRef,useState} from "react";
import {listLibraryPinTargets} from "@/lib/build/library-pin-resolution";
import {LibraryFeedbackForm} from "./library-feedback-form";
import {type LibraryTargetKey,libraryAreas,libraryDraftLabels,libraryLocateTarget} from "@/lib/build/library-draft";

type Target=ReturnType<typeof listLibraryPinTargets>[number];

export function LibraryPlanPicker({locationName,feedback}: {locationName: string; feedback?: string}) {
  const [selected,setSelected]=useState<LibraryTargetKey>();
  const expected=feedback ? "?dearbuild=feedback" : "?dearbuild=plan";
  const previous=useRef<string | null>(null);
  function choose(key:LibraryTargetKey) {
    if (!feedback) return location.replace("/dearbuild#plan-"+key);
    previous.current=(document.activeElement as HTMLElement)?.dataset.pick ?? key;
    history.pushState({feedbackEditor:true},"",location.href);
    setSelected(key);
  }
  function back() {
    if (history.state?.feedbackEditor) history.back();
    else setSelected(undefined);
  }
  useLayoutEffect(()=>{
    if (!selected) return;
    const dismiss=()=>setSelected(undefined);
    window.addEventListener("popstate",dismiss);
    return ()=>window.removeEventListener("popstate",dismiss);
  },[selected]);
  const [hash,setHash]=useState("");
  const locate=libraryLocateTarget(hash);
  const locating=hash.startsWith("#locate-");
  const exitPreview=useRef<HTMLAnchorElement>(null);
  const [areaMode, setAreaMode] = useState(false);
  const areaTrigger = useRef<HTMLButtonElement>(null);
  const firstArea = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (selected) return;
    if (previous.current) {
      const trigger=panel.current?.querySelector<HTMLButtonElement>(`[data-pick="${CSS.escape(previous.current)}"]`);
      previous.current=null;
      if (trigger) {trigger.focus(); return;}
    }
    if (locating) exitPreview.current?.focus({preventScroll:true});
    else if (areaMode) firstArea.current?.focus();
    else areaTrigger.current?.focus();
  }, [areaMode,locating,selected]);
  const panel=useRef<HTMLDialogElement>(null);
  const [targets,setTargets]=useState<Target[]>([]);
  function current() {
    const root=panel.current?.closest<HTMLElement>("main[data-library-view=sources]");
    if(!root || location.pathname!=="/studio/library" || location.search!==expected) return [];
    return listLibraryPinTargets({root,routeTemplate:"/studio/library",view:"sources"})
      .filter(({button,rect})=>!button.disabled && rect.bottom>0 && rect.right>0 && rect.left<innerWidth && rect.top<innerHeight);
  }
  useLayoutEffect(()=>{
    const dialog=panel.current!;
    dialog.showModal();
    const update=()=>{
      setHash(location.hash);
      setTargets(current());
    };
    update();
    const observer=new ResizeObserver(update);
    const root=dialog.closest("main");
    if(root) observer.observe(root);
    // A replacement or duplicate can invalidate a placement without resizing the page.
    const mutations=new MutationObserver(records=>{
      if(records.some(record=>!dialog.contains(record.target))) update();
    });
    if(root) mutations.observe(root,{childList:true,subtree:true,attributes:true,
      attributeFilter:["type","disabled","hidden","aria-hidden","class","style","data-library-view",
        "data-dearbuild-placement","data-dearbuild-placement-version"]});
    window.addEventListener("hashchange",update);
    window.addEventListener("resize",update);
    window.addEventListener("scroll",update,true);
    return ()=>{
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener("hashchange",update);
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
    choose(match.key);
  }
  const area=locate ? Object.keys(libraryAreas).indexOf(locate) : -1;
  const control=targets.find(t=>t.key===locate);
  const page=locate==="studio.library";
  const upper=area>=6 || (control && control.rect.top>innerHeight/2);
  const workspace = <p className="break-words text-xs text-form-muted">
    Estio · Location · <bdi>{locationName}</bdi>
  </p>;
  return <dialog ref={panel} aria-labelledby="plan-target" onCancel={e=>{
    e.preventDefault();
    if (selected) back();
    else if (areaMode && !locating) setAreaMode(false);
    else location.replace("/studio/library");
  }}
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-form-ink backdrop:bg-black/20">
    {selected && feedback ? <LibraryFeedbackForm page={feedback} target={selected} workspace={workspace} back={back} /> : locating ? <>
      {(control || area>=0) && <div aria-hidden="true" data-library-highlight=""
        className="pointer-events-none absolute rounded-lg border-2 border-form-accent ring-2 ring-white"
        style={control ? {top:control.rect.top,left:control.rect.left,width:control.rect.width,height:control.rect.height} :
          {top:Math.floor(area/3)*100/3+"%",left:(area%3)*100/3+"%",width:"33.333%",height:"33.333%"}}/>}
      <div className={"absolute inset-x-3 mx-auto max-h-[45%] max-w-lg space-y-2 overflow-auto rounded-2xl bg-form-surface p-4 shadow-lg "+(upper?"top-4":"bottom-4")}>
        <p className="text-xs text-form-muted">Reviewer-reported</p>
        {workspace}
        <h2 id="plan-target" className="font-semibold">{locate ? libraryDraftLabels[locate] : "Unknown Library target"}</h2>
        <p role="status" className="text-sm">{page ? "This is the current Library page." :
          area>=0 ? "This area uses the current screen. The content can differ from the original view." :
          control ? "The outline shows the matching control on this page today." :
          "Cannot identify this control in the current view. Reattach the original in Saved comments."}</p>
        <a ref={exitPreview} className="inline-block rounded-xl bg-form-soft px-3 py-2 text-sm" href="/studio/library">Exit preview</a>
      </div>
    </> : areaMode ? <div className="grid h-full grid-cols-3 grid-rows-3">
      <h2 id="plan-target" className="sr-only">Pick an area of the visible Library</h2>
      {Object.entries(libraryAreas).map(([key,label],index) =>
        <button key={key} data-pick={key} type="button" ref={index===0 ? firstArea : undefined} aria-label={label}
          className="border border-white/90 bg-transparent hover:bg-blue-500/20 focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-form-accent"
          onClick={()=>{
            if(location.pathname==="/studio/library" && location.search===expected &&
              panel.current?.closest("main[data-library-view=sources]"))
              choose(key as LibraryTargetKey);
          }}>
          <span className="inline-block max-w-full rounded-xl bg-form-surface px-2 py-1 text-xs">{label.replace(" of the visible Library","")}</span>
        </button>
      )}
      <button type="button" className="absolute inset-x-1/4 bottom-3 rounded-xl bg-form-surface p-3 text-sm shadow-lg"
        onClick={()=>setAreaMode(false)}>Back to controls</button>
    </div> : <>
    {targets.map(target=><button type="button" key={target.key} data-pick={"overlay-"+target.key} onClick={()=>select(target)}
      aria-label={"Pick "+libraryDraftLabels[target.key]}
      className="fixed rounded-lg border-2 border-form-accent bg-transparent ring-2 ring-white focus-visible:outline focus-visible:outline-4"
      style={{top:target.rect.top,left:target.rect.left,width:target.rect.width,height:target.rect.height}}/>)}
    <div className="absolute inset-x-3 bottom-4 mx-auto max-h-[45%] max-w-lg space-y-3 overflow-auto rounded-2xl bg-form-surface p-4 shadow-lg">
      <h2 id="plan-target" className="font-semibold">{feedback ? "Where do you want to leave feedback?" : "What would you like to change?"}</h2>
      {workspace}
      <p className="text-sm">Pick a control, an area or the whole page. {feedback ? "You can review your comment before saving." : "Nothing is saved or sent here."}</p>
      <p className="text-xs text-form-muted">Each Location has its own Library. Substo Brand content stays in Substo.</p>
      <div className="flex flex-wrap gap-2 text-sm">
        {targets.map(target=><button key={target.key} data-pick={target.key} type="button" className="rounded-xl bg-form-soft px-3 py-2"
          onClick={()=>select(target)}>{libraryDraftLabels[target.key]}</button>)}
        <button ref={areaTrigger} type="button" className="rounded-xl bg-form-soft px-3 py-2"
          onClick={()=>setAreaMode(true)}>Pick an area</button>
        {feedback ? <button data-pick="studio.library" type="button" className="rounded-xl bg-form-soft px-3 py-2" onClick={()=>choose("studio.library")}>Whole page</button> :
          <a href="/dearbuild#plan-studio.library" className="rounded-xl bg-form-soft px-3 py-2">Whole page</a>}
        <a href="/studio/library" className="px-3 py-2">Cancel</a>
      </div>
    </div>
    </>}
  </dialog>;
}
