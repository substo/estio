"use client";

import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { projectLearningDetail } from "@/lib/studio/knowledge-project-learning-status";
import { useAdaptiveRefresh } from "../../../../_components/auto-refresh";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { projectSourcePolicy, type ProjectSourcePolicy } from "@/lib/studio/knowledge-agent/project-policy";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";

const list = (value: FormDataEntryValue | null) => [...new Set(String(value ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean))];

export function LearnProjectControl({ checkoutState, initiallyOpen = false, saved = [] }: {
  checkoutState?: KnowledgeCheckoutState; initiallyOpen?: boolean; saved?: ProjectSourcePolicy[];
}) {
  const router = useRouter();
  const panel = useOptionalKnowledgeChatPanel();
  const checkouts = checkoutState?.checkouts ?? [];
  const deviceId = checkoutState?.mac?.id;
  const [open, setOpen] = useState(initiallyOpen);
  const [root, setRoot] = useState(checkouts[0]?.path ?? "");
  const first = saved.find(policy => policy.root === checkouts[0]?.path);
  const [selectedRef, setSelectedRef] = useState(first?.ref ?? "");
  const [localOnly, setLocalOnly] = useState(first?.localOnly ?? false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const savedForRoot = saved.filter(policy => policy.root === root);
  const policy = savedForRoot.find(policy => policy.ref === selectedRef);
  const status = checkoutState?.projectOverviewStatus?.find(item => item.root === root && item.ref === selectedRef);

  const runs = checkoutState?.projectOverviewRuns ?? [];
  const run = runs.find(item => item.root === root && item.ref === selectedRef)?.run;
  const needsLocalUpdate = localOnly && checkoutState?.projectOllamaVersion !== 1;
  const active = runs.some(item => item.run.state === "preparing");
  useAdaptiveRefresh(active, async () => { router.refresh(); });

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deviceId || !panel) return;
    const data = new FormData(event.currentTarget);
    const branch = String(data.get("ref") ?? "").trim();
    const settings = projectSourcePolicy.safeParse({
      root, ref: branch.startsWith("refs/") ? branch : `refs/heads/${branch}`,
      localOnly, providers: localOnly ? policy?.providers ?? [] : data.getAll("providers"), exclude: list(data.get("exclude")), include: list(data.get("include")),
      preferences: String(data.get("preferences") ?? ""), conversationRoots: list(data.get("conversationRoots")), conversationProviders: data.getAll("conversationProviders"),
    });
    if (!settings.success || !localOnly && !settings.data.providers.length) {
      setError("Enter a valid branch and paths. Select a subscription or choose Local only.");
      return;
    }
    setOpen(false);
    panel.send("Learn the project overview", trigger.current ?? undefined, { deviceId, policy: settings.data });
  }

  if (!checkouts.length) return <Link href={DEVICE_ROUTES.computer} className="studio-action">Allow a project folder to learn</Link>;
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button ref={trigger} variant={null} size={null} className="studio-action studio-action-primary"
      disabled={!panel}>Learn project overview</Button></DialogTrigger>
    {active && <span className="text-xs text-muted-foreground" role="status">Learning project overview…</span>}
    <DialogContent className="studio-visual-dialog max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Learn project overview</DialogTitle>
        <DialogDescription>Studio maps the selected Git branch on your Mac. Studio saves redacted citations and applies the source’s learning mode. Codex and Claude can send redacted project content to OpenAI or Anthropic.</DialogDescription>
      </DialogHeader>
      {checkoutState?.projectOverviewVersion !== 1 ? <p>Update the Studio companion on your Mac to enable project learning.</p> :
      <form className="space-y-4" onSubmit={start}>
        <div className="grid gap-1">
          <Label htmlFor="learn-folder">Project folder</Label>
          <select id="learn-folder" className="min-h-11 w-full rounded-md border bg-background px-2 text-sm" required value={root}
            onChange={event => {
              const next = event.target.value;
              const first = saved.find(item => item.root === next);
              setRoot(next);
              setSelectedRef(first?.ref ?? "");
              setLocalOnly(first?.localOnly ?? false);
              setError("");
            }}>
            {checkouts.map(({ path }) => <option key={path} value={path}>{path}</option>)}
          </select>
        </div>
        {savedForRoot.length > 0 && <div className="grid gap-1">
          <Label htmlFor="learn-scope">Saved scope</Label>
          <select id="learn-scope" className="min-h-11 rounded-md border bg-background px-2 text-sm" value={selectedRef} onChange={event => {
            const next = event.target.value;
            setSelectedRef(next);
            setLocalOnly(savedForRoot.find(item => item.ref === next)?.localOnly ?? false);
          }}>
            <option value="">New branch scope</option>
            {savedForRoot.map(item => <option key={item.ref} value={item.ref}>{item.ref}</option>)}
          </select>
        </div>}
        <div key={root + selectedRef} className="space-y-4">
          <div className="grid gap-1">
            <Label htmlFor="learn-ref">Git branch</Label>
            <Input id="learn-ref" name="ref" required maxLength={160} placeholder="main" defaultValue={policy?.ref ?? ""} readOnly={Boolean(policy)} />
          </div>
          {status && <p className="text-sm text-muted-foreground">
            Last pass <time dateTime={status.learnedAt}>{status.learnedAt.slice(0, 10)}</time>.
            {status.commit && <> Last covered commit <code>{status.commit.slice(0, 12)}</code>.</>}
            {status.remaining > 0 && <> Areas still to review: {status.remaining}.</>}
            {status.historyPending && <> Commit history review is pending.</>}
            {status.metadataPending && <> Conversation metadata review is pending.</>}
          </p>}
          {run && <div className="flex flex-wrap gap-x-2 text-sm text-muted-foreground" role="status">
            {run.state === "preparing" && <span>{run.passes ? `${run.passes} passes saved. Learning continues.` : "Preparing to learn."}</span>}
            {run.applied > 0 && <span>Applied {run.applied} changes.</span>}
            {run.firstUpdateId && <Link className="underline" href={`?update=${run.firstUpdateId}`}>Review {run.proposed} updates</Link>}
            {run.reason && <span>{projectLearningDetail(run.reason)}</span>}
          </div>}
          <label className="flex items-center gap-2"><input type="checkbox" checked={localOnly} onChange={event => setLocalOnly(event.target.checked)} /> Local only</label>
          {localOnly && <p className="text-sm text-muted-foreground">Ollama uses the installed Research model on this Mac with cloud features off. The run waits for that model and uses no subscription or paid API. Studio saves proposals and redacted quotes as citations. Later uses of approved Knowledge follow the subject’s usual settings. {needsLocalUpdate && "Update the Studio companion to run this scope."}</p>}
          <fieldset hidden={localOnly} disabled={localOnly} className="space-y-2">
            <legend className="font-medium">Permitted subscriptions</legend>
            <p className="text-sm text-muted-foreground">If you select both, Studio follows the Research order and can switch before generation starts.</p>
            <label className="mr-4"><input type="checkbox" name="providers" value="codex" defaultChecked={policy?.providers.includes("codex")} /> Codex</label>
            <label><input type="checkbox" name="providers" value="claude" defaultChecked={policy?.providers.includes("claude")} /> Claude</label>
          </fieldset>
          <details className="space-y-3">
            <summary className="cursor-pointer">Paths and learning preferences</summary>
            <div className="grid gap-2">
              <Label htmlFor="learn-include">Include only these relative paths, one per line</Label>
              <textarea id="learn-include" name="include" className="rounded-md border bg-background p-2" rows={2} defaultValue={policy?.include.join("\n")} />
              <Label htmlFor="learn-exclude">Exclude relative paths, one per line</Label>
              <textarea id="learn-exclude" name="exclude" className="rounded-md border bg-background p-2" rows={2} defaultValue={policy?.exclude.join("\n")} />
              <Label htmlFor="learn-preferences">Learning preferences</Label>
              <textarea id="learn-preferences" name="preferences" className="rounded-md border bg-background p-2" rows={2} maxLength={600} defaultValue={policy?.preferences} />
              <Label htmlFor="learn-conversation-roots">Permitted conversation locations, one absolute path per line</Label>
              <textarea id="learn-conversation-roots" name="conversationRoots" className="rounded-md border bg-background p-2" rows={2} defaultValue={policy?.conversationRoots.join("\n")} />
              <p className="text-sm text-muted-foreground">Use the full path to an approved T3 Code, Codex or Claude Code storage location. The overview reads recent metadata. Topic learning reads exchanges.</p>
              <fieldset>
                <legend className="text-sm">Permitted conversation providers</legend>
                {[["t3", "T3 Code"], ["codex", "Codex"], ["claude", "Claude"]].map(([value, name]) =>
                  <label key={value} className="mr-4"><input type="checkbox" name="conversationProviders" value={value}
                    defaultChecked={policy?.conversationProviders.some(provider => provider === value)} /> {name}</label>)}
              </fieldset>
            </div>
          </details>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="submit" disabled={run?.state === "preparing"}>{needsLocalUpdate ? "Save local-only scope" : (status?.remaining || status?.historyPending || status?.metadataPending) ? "Continue project overview" : "Learn project overview"}</Button></DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}
