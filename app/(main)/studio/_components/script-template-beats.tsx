import type { ScriptTemplateBeat } from "@/lib/studio/script-template-policy";

export function ScriptTemplateBeats({ beats }: { beats: readonly ScriptTemplateBeat[] }) {
  return (
    <ol className="fm-body" style={{ listStyle: "decimal", paddingLeft: "1.25rem", display: "grid", gap: "0.5rem" }}>
      {beats.map((beat, index) => (
        <li key={index}><strong>{beat.name}</strong><p className="fm-meta fm-prose">{beat.guidance}</p></li>
      ))}
    </ol>
  );
}
