"use client";
import { BinDeleteButton } from "../bin-delete-button";
import type { AssetGroups } from "@/lib/studio/workspace/assets";

const Row = ({ children }: { children: React.ReactNode }) => <li className="fm-item" style={{ gap: "0.25rem" }}>{children}</li>;
const Heading = ({ children, count }: { children: React.ReactNode; count: number }) => <h3 className="fm-h4 flex items-baseline justify-between"><span>{children}</span><span>{count}</span></h3>;

/** The footage you shot. Narration lives on each script block, and every export is a version in the player, so neither is listed here. Unfinished uploads live in the upload control's "Needs attention". */
export function AssetsRail({ locationId, groups, uploadSlot }: { locationId: string; groups: AssetGroups; uploadSlot: React.ReactNode }) {
  return (
    <aside aria-label="Assets" className="fm-body space-y-5">
      <section className="space-y-2"><Heading count={groups.footage.length}>Footage</Heading>
        <p className="fm-meta">What you shot and uploaded.</p>
        {uploadSlot}
        {groups.footage.length ? <ul className="space-y-2">{groups.footage.map(a => (
          <Row key={a.id}><p className="fm-h4 break-words">{a.name}</p><p className="fm-meta">{a.provenance} · {a.size}</p>
            <div className="flex flex-wrap items-center gap-3"><a className="fm-btn fm-btn--link fm-btn--sm" href={`/studio/uploads/${a.id}?inline=1`} target="_blank" rel="noreferrer">Preview</a>
              <BinDeleteButton locationId={locationId} kind="upload" id={a.id} name={a.name} label="Move to Bin" /></div></Row>))}</ul>
          : <p className="fm-meta">No footage yet. Add the clips you shot, then make the video.</p>}
      </section>
    </aside>
  );
}
