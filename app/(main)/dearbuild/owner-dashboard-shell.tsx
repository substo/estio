"use client";

import { ArrowLeft, BookOpen, Boxes, BriefcaseBusiness, House, Layers3, MessageSquare, Settings } from "lucide-react";
import { useId, type ReactNode } from "react";
import { FormScope } from "@/components/form";
import type { LookupEdition } from "./owner-lookup-read";
import { editionName } from "./talk-selection";

export const ownerEditions = ["estio", "substo"] as const;

const destinations = [
  { id: "home", label: "Home", icon: House },
  { id: "product", label: "Product", icon: Boxes },
  { id: "chats", label: "Chats", icon: MessageSquare },
  { id: "work", label: "Work", icon: BriefcaseBusiness },
  { id: "playbook", label: "Playbook", icon: BookOpen },
] as const;

export type OwnerView = typeof destinations[number]["id"] | "settings";

export function OwnerDashboardShell({ view, setView, app, setApp, children, taskAttention }: {
  taskAttention?: boolean;
  view: OwnerView;
  setView: (view: OwnerView) => void;
  app?: LookupEdition;
  setApp: (app?: LookupEdition) => void;
  children: ReactNode;
}) {
  const taskNotice = useId();
  return <FormScope frame className="min-h-dvh bg-form-soft text-form-ink">
    <header className="border-b border-form-line bg-form-surface">
      <div className="mx-auto max-w-7xl px-3 sm:px-7 lg:px-10">
        <div className="flex min-h-[3.625rem] flex-wrap items-center justify-between gap-x-2 py-1 sm:gap-x-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <a href="/platform" className="inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-sm font-medium text-form-muted hover:bg-form-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent">
              <ArrowLeft size={16} aria-hidden />Platform
            </a>
            <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-form-accent text-form-on-accent sm:grid">
              <Layers3 className="size-[1.125rem]" aria-hidden="true" />
            </span>
            <h1 className="text-lg font-semibold tracking-tight">DearBuild</h1>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            <label className="flex items-center gap-2">
              <span className="sr-only text-sm font-medium text-form-muted sm:not-sr-only">Edition</span>
              <select className="fm-field min-h-11 !rounded-lg !py-1 !pl-2.5 !pr-1 text-sm sm:!pl-3"
                value={app ?? ""} onChange={event => {
                  const value = event.target.value;
                  setApp(value === "estio" || value === "substo" ? value : undefined);
                }}>
                <option value="">All editions</option>
                {ownerEditions.map(edition => <option key={edition} value={edition}>{editionName[edition]}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => setView("settings")} aria-current={view === "settings" ? "page" : undefined}
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium text-form-muted hover:bg-form-soft hover:text-form-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent aria-[current=page]:bg-form-tile-blue aria-[current=page]:text-form-accent sm:px-3">
              <Settings className="size-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Settings</span>
            </button>
          </div>
        </div>
        <span className="sr-only" role="status" id={taskNotice}>{taskAttention ? "An Ask AI task needs your attention in Work." : ""}</span>
        <nav aria-label="DearBuild" className="grid grid-cols-5 sm:flex sm:gap-3">
          {destinations.map(({ id, label, icon: Icon }) =>
            <button key={id} type="button" aria-describedby={id === "work" && taskAttention ? taskNotice : undefined} onClick={() => setView(id)} aria-current={view === id ? "page" : undefined}
              className="flex min-h-12 flex-col items-center justify-center gap-0.5 border-b-2 border-transparent px-1 text-xs font-medium text-form-muted hover:bg-form-soft hover:text-form-ink focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-form-accent aria-[current=page]:border-form-accent aria-[current=page]:text-form-accent sm:flex-row sm:gap-2 sm:rounded-t-md sm:px-3 sm:text-sm">
              <span className="relative shrink-0" aria-hidden="true">
                <Icon className="size-4" />
                {id === "work" && taskAttention && <span className="absolute -right-2 -top-1 size-2.5 rounded-full bg-form-accent ring-2 ring-form-surface" />}
              </span>
              {label}
            </button>)}
        </nav>
      </div>
    </header>
    <main className="mx-auto flex max-w-7xl flex-col gap-3 px-3 pb-12 pt-3 [overflow-wrap:anywhere] sm:gap-6 sm:px-7 sm:pt-6 lg:px-10">
      {children}
    </main>
  </FormScope>;
}
