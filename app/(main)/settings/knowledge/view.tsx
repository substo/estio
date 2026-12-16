import { CreatorMemory } from "../../studio/_components/creator-memory";
import { FormButtonLink } from "@/components/form/button";
import { ListRow } from "@/components/form/content";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import type { TriagePreferences } from "@/lib/studio/knowledge-triage-policy";
import { ReviewPreferences } from "../../studio/(tenant)/knowledge/review-preferences";
import { SettingsCard, SettingsPage } from "../_components/settings-ui";
import type { saveLocationReviewPreferences } from "./actions";

const controls = [
  { title: "Research models", href: "/settings/ai#ai-task-research", description: "Choose which models Knowledge uses for Research." },
  { title: "Search indexing", href: "/settings/ai#knowledge-embeddings", description: "Use a paired Mac to index Knowledge for search by meaning." },
  { title: "Knowledge run limits", href: "/settings/ai#knowledge-run-limits", description: "Set token and time limits and cap the paid cost of hosted summaries.", adminOnly: true },
  { title: "Team use of my subscription", href: "/settings/ai#subscription-sharing-title", description: "Allow your Mac subscription to process saved pastes from teammates." },
  { title: "Scheduled outline comparisons", href: "/settings/ai#scheduled-outline-permission-title", description: "Manage permission to use your paired Mac for subjects you created." },
];

export function KnowledgeSettingsView({ app, locationId, locationName, preferences, save }: {
  app: "estio" | "substo"; locationId: string; locationName: string; preferences?: TriagePreferences;
  save?: (requestId: string, rules: Parameters<typeof saveLocationReviewPreferences>[2]) => ReturnType<typeof saveLocationReviewPreferences>;
}) {
  const { tenant, tenantTitle } = crmVocabulary(app);
  return <SettingsPage title="Knowledge settings"
    crumbs={[{ label: "Settings", href: "/settings" }, { label: "Knowledge" }]}
    lead={<>Applies across subjects in this {tenant}, <strong className="[overflow-wrap:anywhere]">{locationName}</strong>.</>}>
    <SettingsCard id="shared-review" title="Shared review" help="Guide what the agent recommends keeping or skipping across subjects. Each change still follows its own approval rules.">
      {!preferences ? <p className="fm-meta" role="status">Review preferences are unavailable.</p>
        : save ? <ReviewPreferences key={locationId} locationId={locationId}
          scopes={[{ id: null, label: `Whole ${tenantTitle}`, prefs: preferences }]} saveDirectRules={save} />
        : <>
          <p className="fm-meta">Only a signed-in {tenant} admin can change these preferences.</p>
          {preferences.rules.length > 0
            ? <ul aria-label="Saved preferences" className="fm-set-list">{preferences.rules.map(rule =>
              <li key={rule.id} className="fm-set-item [overflow-wrap:anywhere]">{rule.text}</li>)}</ul>
            : <p className="fm-meta">No shared preferences yet.</p>}
        </>}
    </SettingsCard>
    {save ? <SettingsCard id="studio-memory" title="Studio memory"
      help="Save your purpose, limits and preferences for future Brainstorm and script chats. Edit your offer, audience and voice in your brand profile."
      actions={<div className="flex flex-wrap gap-2"><CreatorMemory key={locationId} locationId={locationId} locationName={locationName} />
        <FormButtonLink href="/studio/brand-profile">Brand profile</FormButtonLink></div>} /> : null}
    <SettingsCard id="knowledge-ai" title="AI and search">
      <div className="fm-list">
        {controls.filter(control => !control.adminOnly || save).map(({ title, href, description }) =>
          <ListRow key={href} href={href} title={title} sub={description} />)}
      </div>
    </SettingsCard>
    <SettingsCard id="subject-specific" title="Subject settings"
      help="Open a subject to manage its sources, collection schedule, approval, and reading levels."
      actions={<FormButtonLink href="/studio/knowledge">Choose a subject</FormButtonLink>} />
  </SettingsPage>;
}
