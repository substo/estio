import { notFound } from "next/navigation";
import { FormPage } from "@/components/form";
import { FormButtonLink } from "@/components/form/button";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { getClerkBrandKeys } from "@/lib/auth/clerk-runtime";
import { isWebPushConfigured } from "@/lib/notifications/push";
import { accessSender, mailConfig, ready } from "@/lib/access/mail";
import { policy } from "@/lib/access/store";
import { labels, notices } from "@/lib/access/policy";
import db from "@/lib/db";

const eventNames: Record<string, string> = {
  pending: "New or reopened request",
  waitlisted: "Waitlisted",
  question: "Information requested",
  reply: "Applicant reply",
  invited: "Invitation issued",
  expired: "Invitation expired",
  declined: "Declined",
  blocked: "Blocked",
  active: "Account activated",
  suspended: "Suspended",
  revoked: "Access revoked",
  restored: "Access restored",
  mode: "Registration settings changed",
};

export default async function Notifications({
  searchParams,
}: {
  searchParams: Promise<{ app?: string }>;
}) {
  if (!(await getPlatformAdminContext())) notFound();
  const app = (await searchParams).app === "substo" ? "substo" : "estio";
  const { region, owner } = mailConfig();
  const [settings, admin, [queue]] = await Promise.all([
    policy(app),
    owner
      ? db.user.findFirst({
          where: {
            authRealm: "estio",
            platformRole: "PLATFORM_ADMIN",
            email: { equals: owner, mode: "insensitive" },
          },
          select: { id: true },
        })
      : null,
    db.$queryRaw<
      { retry: number }[]
    >`select count(*)::int retry from access_delivery d join access_event e on e.id=d.event where e.realm=${app} and d.audience in ('owner','applicant') and d.sent is null and d.attempts>0`,
  ]);
  const daily = notices.filter((k) => settings.digest.includes(k));
  const routes = [
    [
      "Sign-in codes and password resets",
      "Clerk",
      "Account holder",
      "On request",
    ],
    ["Early access code", "Amazon SES", "Applicant", "On request"],
    [
      "New account invitation",
      "Clerk",
      "New user",
      "On approval or direct invite",
    ],
    [
      "Invitation for an existing account",
      "Amazon SES",
      "Existing user",
      "On approval or direct invite",
    ],
    [
      "Receipt, waitlist, questions and decisions",
      "Amazon SES",
      "Applicant",
      "On each change",
    ],
    [
      "Expiry, activation and restoration",
      "Amazon SES",
      "Account holder",
      "On each change",
    ],
    [
      "Suspension or revocation",
      "Amazon SES",
      "Account holder",
      "If you choose to notify",
    ],
    [
      "Access reviews and account changes",
      "Dashboard",
      "Platform admin",
      "On each change",
    ],
    [
      "Owner alerts",
      "Amazon SES",
      owner || "Owner address missing",
      daily.length === 0
        ? "Immediate"
        : daily.length === notices.length
          ? "Daily"
          : "Immediate and daily",
    ],
    [
      "Library imports and knowledge updates",
      "In app",
      "Workspace user",
      "When ready or action is needed",
    ],
    [
      "Browser alerts",
      "Web Push",
      "Subscribed devices",
      isWebPushConfigured() ? "For enabled alerts" : "Setup required",
    ],
    [
      "CRM conversations",
      "Connected mailbox",
      "Contact",
      "When a team member sends email",
    ],
  ];
  return (
    <FormPage width="page" className="space-y-5">
      <header className="fm-page-head">
        <div>
          <a className="fm-meta" href="/admin/platform">
            ← Platform overview
          </a>
          <h1 className="fm-title fm-title--compact">
            Email &amp; notifications
          </h1>
        </div>
        <FormButtonLink href={"/admin/platform/access#" + app}>
          Manage access alerts
        </FormButtonLink>
      </header>
      <nav
        aria-label="Application"
        className="flex flex-wrap items-center gap-2"
      >
        {(["estio", "substo"] as const).map((key) => (
          <a
            key={key}
            href={"?app=" + key}
            aria-current={key === app ? "page" : undefined}
            className={key === app ? "fm-btn fm-btn--primary" : "fm-btn"}
          >
            {key === "estio" ? "Estio" : "Substo"}
          </a>
        ))}
        <span className="fm-meta">{labels[settings.mode]}</span>
      </nav>
      <dl className="grid gap-3 md:grid-cols-2">
        <div className="fm-panel min-w-0 p-4">
          <dt className="fm-meta">
            App email · Amazon SES {region && "· " + region}
          </dt>
          <dd className="break-all font-medium">{accessSender[app]}</dd>
          {!ready() && <dd role="alert">Email configuration incomplete</dd>}
          {owner && !admin && (
            <dd role="alert">
              Owner address does not match a platform administrator
            </dd>
          )}
          {queue.retry > 0 && (
            <dd role="status">
              {queue.retry} access emails await confirmation or retry
            </dd>
          )}
        </div>
        <div className="fm-panel min-w-0 p-4">
          <dt className="fm-meta">Authentication and invitations</dt>
          <dd className="font-medium">
            Clerk ·{" "}
            {getClerkBrandKeys(app) ? "Keys configured" : "Keys missing"}
          </dd>
          <dd className="fm-meta">
            Clerk controls the sender and delivery settings for each template.
          </dd>
        </div>
      </dl>
      <section
        aria-label="Message routing"
        className="fm-panel overflow-hidden"
      >
        <div
          aria-hidden="true"
          className="hidden md:grid grid-cols-[2fr_1fr_1.5fr_1.5fr] gap-3 px-4 py-3 fm-meta"
          style={{ background: "var(--form-soft)" }}
        >
          <span>Event</span>
          <span>Service</span>
          <span>Recipient</span>
          <span>Timing</span>
        </div>
        {routes.map(([event, service, recipient, timing]) => (
          <div
            key={event}
            className="grid gap-1 border-b last:border-b-0 px-4 py-3 text-sm md:grid-cols-[2fr_1fr_1.5fr_1.5fr] md:gap-3 md:items-center"
          >
            <strong className="font-medium">{event}</strong>
            <span>
              <span className="fm-tag">{service}</span>
            </span>
            <span className="min-w-0 break-words">
              <span className="md:hidden fm-meta">To · </span>
              {recipient}
            </span>
            <span className="fm-meta">{timing}</span>
          </div>
        ))}
      </section>
      <details className="fm-panel p-4">
        <summary className="cursor-pointer">
          Owner email schedule · {daily.length} daily,{" "}
          {notices.length - daily.length} immediate
        </summary>
        <dl className="mt-3 space-y-2">
          {notices.map((kind) => (
            <div key={kind} className="flex justify-between gap-3 text-sm">
              <dt>{eventNames[kind]}</dt>
              <dd>{daily.includes(kind) ? "Daily" : "Immediate"}</dd>
            </div>
          ))}
        </dl>
      </details>
    </FormPage>
  );
}
