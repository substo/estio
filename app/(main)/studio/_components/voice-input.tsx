"use client";

import { useId, useRef } from "react";
import { Mic, MicOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDictation } from "./use-dictation";

export function VoiceInput({ label, placeholder, limit, value, update, autoFocus = false }: {
  label: string; placeholder: string; limit: number; value: string; update: (next: string) => void; autoFocus?: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation(heard => {
    if (!field.current) return;
    const current = field.current.value;
    update([current.trimEnd(), heard].filter(Boolean).join(" ").slice(0, limit));
  });
  return <div className="space-y-1">
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1 text-sm">
        <label className="font-medium" htmlFor={id}>{label}</label>
        <textarea id={id} autoFocus={autoFocus} className="fm-field mt-1 !min-h-0 w-full font-normal" ref={field} rows={2} placeholder={placeholder}
          maxLength={limit} value={value} onChange={event => update(event.target.value)} />
      </div>
      {voice.supported ? <Button type="button" className="size-11 shrink-0" variant="outline" aria-pressed={voice.listening}
        aria-label={voice.listening ? "Stop dictation" : "Dictate " + label} onClick={voice.toggle}>
        {voice.listening ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
      </Button> : null}
    </div>
    <p role="status" className="text-xs text-form-muted">{voice.listening ? "Listening…" : voice.note ||
      (!voice.supported ? "Type or use your keyboard’s microphone." : "")}</p>
  </div>;
}
