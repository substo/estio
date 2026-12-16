import type { ReactNode } from "react";
import { CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import { FormPage, FormScope } from "@/components/form";

type Tone = "waiting" | "success" | "error" | "none";

/** One centred status card for the SSO connect pages. */
export function SsoStatus({ tone = "none", icon, title, body, actions, debugInfo = [] }: {
  tone?: Tone; icon?: ReactNode; title: string; body?: ReactNode; actions?: ReactNode; debugInfo?: string[];
}) {
  const glyph = icon ?? (
    tone === "waiting" ? <Loader2 className="h-8 w-8 animate-spin text-form-muted" aria-hidden="true" /> :
    tone === "success" ? <CircleCheck className="h-8 w-8 text-form-ink" aria-hidden="true" /> :
    tone === "error" ? <TriangleAlert className="h-8 w-8 text-form-danger" aria-hidden="true" /> : null
  );
  return (
    <FormScope>
      <FormPage width="narrow" className="min-h-screen content-center justify-items-center gap-4 py-10 text-center">
        <div className="flex w-full max-w-md flex-col items-center gap-4">
          {glyph}
          <h1 className="fm-title fm-title--compact">{title}</h1>
          {body ? <div className="fm-meta">{body}</div> : null}
          {actions ? <div className="flex w-full flex-col items-stretch gap-2">{actions}</div> : null}
          {debugInfo.length > 0 ? (
            <details className="w-full text-left">
              <summary className="cursor-pointer text-xs text-form-muted">Technical details</summary>
              <div className="mt-2 max-h-60 overflow-auto rounded-md bg-form-soft p-3 font-mono text-xs">
                {debugInfo.map((line, i) => <div key={i}>{line}</div>)}
              </div>
            </details>
          ) : null}
        </div>
      </FormPage>
    </FormScope>
  );
}
