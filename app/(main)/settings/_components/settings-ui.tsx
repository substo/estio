import { SettingsBreadcrumb } from "./settings-breadcrumb";
import type { ReactNode } from "react";
import { FormPage } from "@/components/form/content";

/**
 * The one settings layout: a compact head (title, one line of help, actions) and grouped cards.
 * The section nav is the app shell's settings menu. Pages never draw their own nav.
 */
export function SettingsPage({ title, lead, actions, crumbs, width = "form", children }: {
  title: string;
  lead?: ReactNode;
  actions?: ReactNode;
  crumbs?: readonly { label: ReactNode; href?: string }[];
  width?: "form" | "page" | "narrow";
  children?: ReactNode;
}) {
  return <FormPage width={width}>
    <SettingsBreadcrumb title={title} items={crumbs}>
      <header className="fm-page-head">
        <div style={{ display: "grid", gap: "0.25rem", minWidth: 0 }}>
          <h1 className="fm-title fm-title--compact">{title}</h1>
          {lead ? <p className="fm-meta">{lead}</p> : null}
        </div>
        {actions ? <div className="fm-set-actions">{actions}</div> : null}
      </header>
    </SettingsBreadcrumb>
    <div className="fm-set">{children}</div>
  </FormPage>;
}

/** A group of related settings: a clear label, help text and the controls. `danger` makes it the danger zone. */
export function SettingsCard({ id, title, help, actions, danger, children }: {
  id?: string;
  title: string;
  help?: ReactNode;
  actions?: ReactNode;
  danger?: boolean;
  children?: ReactNode;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return <section id={id} aria-labelledby={headingId} className={danger ? "fm-set-card fm-set-card--danger" : "fm-set-card"}>
    <div className="fm-set-head-row">
      <div className="fm-set-head">
        <h2 id={headingId} className="fm-set-title">{title}</h2>
        {help ? <p className="fm-meta">{help}</p> : null}
      </div>
      {actions ? <div className="fm-set-actions">{actions}</div> : null}
    </div>
    {children}
  </section>;
}

/** One setting: label and help on the left, the control on the right. */
export function SettingsRow({ label, help, htmlFor, children }: { label: ReactNode; help?: ReactNode; htmlFor?: string; children?: ReactNode }) {
  return <div className="fm-set-row">
    <div className="fm-set-text">
      {htmlFor ? <label htmlFor={htmlFor} className="fm-h4">{label}</label> : <p className="fm-h4">{label}</p>}
      {help ? <p className="fm-meta">{help}</p> : null}
    </div>
    {children ? <div className="fm-set-control">{children}</div> : null}
  </div>;
}

/** The state of a setting, shown once ("On" or "Off"). Pair it with one button that offers the inverse. */
export function StateTag({ on, onLabel = "On", offLabel = "Off" }: { on: boolean; onLabel?: string; offLabel?: string }) {
  return <span className={on ? "fm-tag fm-tag--ok" : "fm-tag"}>{on ? onLabel : offLabel}</span>;
}
