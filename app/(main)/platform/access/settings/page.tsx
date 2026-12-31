import { Crumbs, FormPage } from "@/components/form";
import { notFound } from "next/navigation";
import {
  SettingsCard,
  SettingsRow,
} from "@/app/(main)/settings/_components/settings-ui";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { policy } from "@/lib/access/store";
import { eventNames, labels, modes, notices } from "@/lib/access/policy";
import { settings } from "../actions";

const groups = [
  ["Requests and invitations", notices.slice(0, 8)],
  ["Accounts and settings", notices.slice(8)],
] as const;
export default async function AccessSettings({
  searchParams,
}: {
  searchParams: Promise<{ app?: string }>;
}) {
  if (!(await getPlatformAdminContext())) notFound();
  const app = (await searchParams).app === "substo" ? "substo" : "estio";
  const current = await policy(app);
  const name = app === "estio" ? "Estio" : "Substo";
  return (
    <FormPage width="form">
      <Crumbs items={[
        { label: "Platform", href: "/platform?edition=" + app },
        { label: "Access requests", href: "/platform/access?realm=" + app },
        { label: "Access settings" },
      ]} />
      <h1 className="fm-title fm-title--compact">Access settings</h1>
      <nav className="flex gap-2" aria-label="Application">
        {["Estio", "Substo"].map((label) => (
          <a
            key={label}
            className={label === name ? "fm-btn fm-btn--primary" : "fm-btn"}
            aria-current={label === name ? "page" : undefined}
            href={"?app=" + label.toLowerCase()}
          >
            {label}
          </a>
        ))}
      </nav>
      <form key={app} action={settings} className="fm-set">
        <input type="hidden" name="realm" value={app} />
        <SettingsCard
          title={name + " registration"}
          help="These rules apply to new signups. Review existing users in Access requests."
        >
          <SettingsRow label="Who can join" htmlFor="mode">
            <select
              className="fm-btn"
              name="mode"
              id="mode"
              defaultValue={current.mode}
            >
              {modes.map((mode) => (
                <option key={mode} value={mode}>
                  {labels[mode]}
                </option>
              ))}
            </select>
          </SettingsRow>
        </SettingsCard>
        {groups.map(([title, keys]) => (
          <SettingsCard
            key={title}
            title={title}
            help="Choose when you receive each owner email."
          >
            {keys.map((key) => (
              <SettingsRow key={key} label={eventNames[key]} htmlFor={key}>
                <select
                  className="fm-btn fm-btn--sm"
                  id={key}
                  name="digest"
                  defaultValue={current.digest.includes(key) ? key : ""}
                >
                  <option value="">Immediately</option>
                  <option value={key}>Daily summary</option>
                </select>
              </SettingsRow>
            ))}
          </SettingsCard>
        ))}
        <div className="sticky bottom-2 flex justify-end">
          <button className="fm-btn fm-btn--primary">
            Save {name} settings
          </button>
        </div>
      </form>
    </FormPage>
  );
}
