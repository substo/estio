"use client";

import { DearBuildNavigation } from "../navigation";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bell, Layers, Plus, Search, Trash2 } from "lucide-react";
import {
  Chip, Citation, Diff, EmptyState, EvidenceCard, FormButton, FormDialog, FormScope, FormToastRegion, ListRow, NotificationItem, ReviewBar,
  SearchField, SegmentedControl, SubjectArtwork, SubjectCard, useFormToast, type ForcedState, type FormTheme,
} from "@/components/form";
import { toHex } from "@/components/form/colour";
import { colourTokens, formRules, motionTokens, radiusTokens, shadowTokens, spaceTokens, typeScale } from "@/components/form/tokens";
import { HomeScreen, ReviewScreen, SubjectScreen, sample } from "./screens";
import { DearBuildAccess, useBuildRequests } from "../access-boundary";

type Recorded = { id: string; name: string; at: string; by: string; canvas: string; guide: string } | null;

const sections = [
  ["principles", "Principles"], ["colours", "Colours"], ["type", "Typography"], ["space", "Spacing and radii"], ["elevation", "Elevation"],
  ["motion", "Motion"], ["components", "Components"], ["screens", "Screens"],
] as const;

/** Re-reads values when the page theme, the app theme (class on <html>) or the system scheme changes. */
function useThemeKey(theme: FormTheme) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick(t => t + 1);
    const observer = new MutationObserver(bump);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const media = matchMedia("(prefers-color-scheme: dark)"); media.addEventListener("change", bump);
    return () => { observer.disconnect(); media.removeEventListener("change", bump); };
  }, []);
  return `${theme}-${tick}`;
}

/** Resolves colour tokens to hex in a pinned light or dark subtree, so both modes always show their real values. */
function useColours(names: string[], mode: "form-light" | "form-dark", key: string) {
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const host = document.createElement("div"), probe = document.createElement("span");
    host.className = mode; host.style.display = "none"; host.append(probe); document.body.append(host);
    const out: Record<string, string> = {};
    for (const n of names) { probe.style.color = `var(${n})`; out[n] = toHex(getComputedStyle(probe).color); }
    host.remove(); setValues(out);
  }, [names, mode, key]);
  return values;
}

function useRaw(names: string[], key: string) {
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement);
    setValues(Object.fromEntries(names.map(n => [n, cs.getPropertyValue(n).trim()])));
  }, [names, key]);
  return values;
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-title`} className="dp-section">
    <div className="dp-section-head"><h2 id={`${id}-title`} className="fm-h2">{title}</h2>{intro && <p className="fm-meta dp-intro">{intro}</p>}</div>
    {children}
  </section>;
}

const allColours = colourTokens.flatMap(g => g.tokens.map(t => t.name));
const rawNames = [...spaceTokens, ...radiusTokens.map(t => t.name), ...motionTokens.map(t => t.name)];

export default function DesignPage({ recorded }: { recorded: Recorded }) {
  return <DearBuildAccess current="Design"><Design recorded={recorded} /></DearBuildAccess>;
}

function Design({ recorded }: { recorded: Recorded }) {
  const [theme, setTheme] = useState<FormTheme>("system");
  const [reduce, setReduce] = useState(false);
  const key = useThemeKey(theme);
  const light = useColours(allColours, "form-light", key), dark = useColours(allColours, "form-dark", key);
  const raw = useRaw(rawNames, key);
  return <FormScope theme={theme} reduceMotion={reduce} className="dp-root">
    <header className="dp-head">
      <DearBuildNavigation current="Design" />
      <div className="dp-title-row">
        <h1 className="fm-title">Design</h1>
        <div className="dp-controls">
          <SegmentedControl label="Page theme" value={theme} onChange={setTheme}
            options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          <FormButton size="sm" aria-pressed={reduce} onClick={() => setReduce(r => !r)}>Reduced motion: {reduce ? "On" : "Off"}</FormButton>
        </div>
      </div>
      <ProjectSystem recorded={recorded} />
    </header>
    <div className="dp-layout">
      <nav aria-label="Sections" className="dp-nav">
        {sections.map(([id, label]) => <a key={id} href={`#${id}`} className="fm-rail-item">{label}</a>)}
      </nav>
      <main className="dp-main">
        <Section id="principles" title="Principles" intro="Minimal white, large bold titles, soft grey surfaces, one dark primary, blue links. These rules also head the taste canvas.">
          <ol className="dp-rules">{formRules.map(r => <li key={r}>{r}</li>)}</ol>
        </Section>

        <Section id="colours" title="Colours" intro="Each token shows its light and dark value. The page theme above switches everything below.">
          {colourTokens.map(g => <div key={g.group} className="dp-group">
            <h3 className="fm-eyebrow">{g.group}</h3>
            <div className="dp-swatches">
              {g.tokens.map(t => <div key={t.name} className="dp-swatch">
                <div className="dp-swatch-pair" aria-hidden="true">
                  <span className="form-light" style={{ background: `var(${t.name})` }} />
                  <span className="form-dark" style={{ background: `var(${t.name})` }} />
                </div>
                <code>{t.name}</code>
                <span className="fm-meta">{t.role}</span>
                <span className="fm-meta dp-values">Light {light[t.name] ?? "…"} · Dark {dark[t.name] ?? "…"}</span>
              </div>)}
            </div>
          </div>)}
        </Section>

        <Section id="type" title="Typography" intro="System sans only (San Francisco on Apple devices). No web fonts are loaded.">
          <div className="dp-type">
            {typeScale.map(t => <div key={t.name} className="dp-type-row">
              <span className={t.className || undefined} style={t.className ? undefined : { font: `${t.name === "--form-text-tile" ? 640 : t.name === "--form-text-row" ? 510 : 550} var(${t.name}) / 1.2 var(--form-font)`, letterSpacing: t.name === "--form-text-tile" ? "var(--form-track-tile)" : undefined }}>{t.sample}</span>
              <span className="fm-meta"><b>{t.role}</b> · {t.spec} · <code>{t.name}</code></span>
            </div>)}
          </div>
        </Section>

        <Section id="space" title="Spacing and radii">
          <div className="dp-two">
            <div className="dp-group">
              <h3 className="fm-eyebrow">Spacing</h3>
              {spaceTokens.map(n => <div key={n} className="dp-space"><span style={{ width: `var(${n})` }} /><code>{n}</code><span className="fm-meta">{raw[n]}</span></div>)}
            </div>
            <div className="dp-group">
              <h3 className="fm-eyebrow">Radii</h3>
              <div className="dp-radii">{radiusTokens.map(t => <div key={t.name} className="dp-radius"><span style={{ borderRadius: `var(${t.name})` }} /><code>{t.name}</code><span className="fm-meta">{raw[t.name]} · {t.role}</span></div>)}</div>
            </div>
          </div>
        </Section>

        <Section id="elevation" title="Elevation" intro="Form separates with soft fills, not borders or shadows. Shadows are reserved for parts that float.">
          <div className="dp-elevation">{shadowTokens.map(t => <div key={t.name} className="dp-shadow" style={{ boxShadow: `var(${t.name})` }}><code>{t.name}</code><span className="fm-meta">{t.role}</span></div>)}</div>
        </Section>

        <Section id="motion" title="Motion" intro="One ease, short durations. With reduced motion (system setting or the toggle above) every duration is zero and the end state shows at once.">
          <div className="dp-motion-tokens">{motionTokens.map(t => <p key={t.name} className="fm-meta"><code>{t.name}</code> {raw[t.name]} · {t.role}</p>)}</div>
          <MotionDemos reduce={reduce} />
        </Section>

        <Section id="components" title="Components" intro="Every state side by side. Hover, active and focus are shown without the pointer; try them live in the first column.">
          <Components />
        </Section>

        <Section id="screens" title="Screens" intro="Real components with fictional data, at phone (390), tablet (820) and desktop (1280) widths. Layouts respond to the frame, through container queries.">
          <Screens />
        </Section>
      </main>
    </div>
  </FormScope>;
}

function ProjectSystem({ recorded }: { recorded: Recorded }) {
  const router = useRouter();
  const { command, isDenied } = useBuildRequests();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const record = async () => {
    if (isDenied()) return;
    setBusy(true); setError("");
    try {
      await command({ action: "design-system", id: "form" });
      if (!isDenied()) router.refresh();
    } catch (e) {
      if (!isDenied()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!isDenied()) setBusy(false);
    }
  };
  if (recorded) return <p className="fm-meta dp-project">This project&apos;s design system is <b>{recorded.name}</b>, recorded in DearBuild on {new Date(recorded.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}. Agents get it with each task through product memory. Canvas: <code>{recorded.canvas}</code>.</p>;
  return <div className="dp-project dp-project--empty">
    <p className="fm-meta">No design system is recorded for this project in DearBuild. This page shows Form, the system in this repository.</p>
    <FormButton size="sm" variant="primary" loading={busy} onClick={record}>Record Form for this project</FormButton>
    {error && <p role="alert" className="fm-meta" style={{ color: "var(--form-removed-text)" }}>{error}</p>}
  </div>;
}

/* ---------------- Motion ---------------- */

function useLoop(enabled: boolean, ms: number, step: () => void) {
  const ref = useRef(step); ref.current = step;
  useEffect(() => { if (!enabled) return; const id = setInterval(() => ref.current(), ms); return () => clearInterval(id); }, [enabled, ms]);
}

function MotionDemos({ reduce }: { reduce: boolean }) {
  const systemReduce = useSystemReducedMotion();
  const still = reduce || systemReduce;
  const [subject, setSubject] = useState(0);
  const [hoverOn, setHoverOn] = useState<ForcedState | undefined>(undefined), [autoplay, setAutoplay] = useState(true);
  const [review, setReview] = useState(0), [dir, setDir] = useState<"next" | "prev">("next");
  const [listKey, setListKey] = useState(0);
  const states: (ForcedState | undefined)[] = [undefined, "hover", "hover", "active", undefined];
  const cycle = useRef(0);
  useLoop(autoplay && !still, 900, () => { cycle.current = (cycle.current + 1) % states.length; setHoverOn(states[cycle.current]); });
  const s = sample.subjects[subject];
  const r = sample.reviews[review];
  const move = (step: 1 | -1) => { setDir(step > 0 ? "next" : "prev"); setReview(i => Math.min(sample.reviews.length - 1, Math.max(0, i + step))); };
  return <div className="dp-demos">
    <figure className="dp-demo">
      <figcaption className="fm-eyebrow">Subject transition</figcaption>
      <div className="fm-chips" role="group" aria-label="Subject">{sample.subjects.map((x, i) => <Chip key={x.id} selected={i === subject} onClick={() => setSubject(i)}>{x.title}</Chip>)}</div>
      <div key={s.id} className="fm-subject-in fm-topichead dp-demo-stage">
        <div><h3 className="fm-h2">{s.title}</h3><p className="fm-meta">{s.meta}</p></div>
        <SubjectArtwork name={s.artwork} size={110} />
      </div>
    </figure>
    <figure className="dp-demo">
      <figcaption className="fm-eyebrow dp-demo-cap">Card hover and press
        <FormButton size="sm" variant="ghost" aria-pressed={!autoplay} disabled={still} onClick={() => { setAutoplay(a => !a); setHoverOn(undefined); }}>{autoplay && !still ? "Pause" : "Play"}</FormButton></figcaption>
      <SubjectCard href="#motion" onClick={e => e.preventDefault()} title={sample.subjects[0].title} meta={sample.subjects[0].meta} artwork="stack" forceState={autoplay && !still ? hoverOn : undefined} className="dp-demo-card" />
    </figure>
    <figure className="dp-demo">
      <figcaption className="fm-eyebrow">Review Next / Prev</figcaption>
      <ReviewBar position={review + 1} total={sample.reviews.length} onPrev={() => move(-1)} onNext={() => move(1)} />
      <div key={review} className="fm-slide dp-demo-stage" data-direction={dir}><p className="fm-meta">{r.topic}</p><h3 className="fm-h3">{r.headline}</h3></div>
    </figure>
    <figure className="dp-demo">
      <figcaption className="fm-eyebrow dp-demo-cap">List item enter <FormButton size="sm" variant="ghost" onClick={() => setListKey(k => k + 1)}>Replay</FormButton></figcaption>
      <div key={listKey} className="fm-list">
        {sample.changes.map((c, i) => <div key={c.id} className="fm-enter" style={{ ["--i" as string]: i }}>
          <ListRow href="#motion" onClick={e => e.preventDefault()} title={c.title} sub={c.sub} time={c.time} symbol={<Layers />} />
        </div>)}
      </div>
    </figure>
  </div>;
}

function useSystemReducedMotion() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: reduce)"); setOn(m.matches);
    const f = () => setOn(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f);
  }, []);
  return on;
}

/* ---------------- Components ---------------- */

const stateCols: { label: string; force?: ForcedState; disabled?: boolean; loading?: boolean }[] = [
  { label: "Default" }, { label: "Hover", force: "hover" }, { label: "Active", force: "active" }, { label: "Focus-visible", force: "focus" },
  { label: "Disabled", disabled: true }, { label: "Loading", loading: true },
];

function Matrix({ title, render, loading = false }: { title: string; render: (c: typeof stateCols[number]) => ReactNode; loading?: boolean }) {
  return <div className="dp-matrix-wrap" role="region" aria-label={`${title} states`} tabIndex={0}>
    <table className="dp-matrix">
      <caption className="fm-eyebrow">{title}</caption>
      <thead><tr>{stateCols.map(c => <th key={c.label} scope="col" className="fm-meta">{c.label}</th>)}</tr></thead>
      <tbody><tr>{stateCols.map(c => <td key={c.label}>{c.loading && !loading ? <span className="fm-meta">—</span> : render(c)}</td>)}</tr></tbody>
    </table>
  </div>;
}

function Components() {
  const [dialog, setDialog] = useState(false);
  const [level, setLevel] = useState<"headlines" | "bullets" | "full">("bullets");
  const [review, setReview] = useState(3);
  const name = useRef<HTMLInputElement>(null);
  const { toast, show, dismiss, hold, release } = useFormToast();
  const confirmToast = useCallback(() => show("Subject archived", { label: "Undo", onClick: () => show("Subject restored") }), [show]);
  const variants = [["primary", "Keep"], ["secondary", "Add subject"], ["ghost", "Cancel"], ["link", "See all"]] as const;
  return <div className="dp-components">
    {variants.map(([v, label]) => <Matrix key={v} title={`Button · ${v}`} loading render={c =>
      <FormButton variant={v} forceState={c.force} disabled={c.disabled} loading={c.loading} icon={v === "secondary" ? <Plus aria-hidden="true" /> : undefined}>{label}</FormButton>} />)}
    <Matrix title="Search field with / hint" render={c => <SearchField label="Search knowledge" placeholder="Search" showHint forceState={c.force === "focus" ? "focus" : undefined} disabled={c.disabled} className="dp-search" />} />
    <Matrix title="Chip" render={c => <div className="fm-chips"><Chip selected forceState={c.force} disabled={c.disabled}>All</Chip><Chip selected={false} forceState={c.force} disabled={c.disabled}>Decisions</Chip></div>} />
    <Matrix title="Segmented control" render={c => <SegmentedControl label={`Reading level, ${c.label}`} value={level} onChange={setLevel}
      forceState={c.force ? { value: "full", state: c.force } : undefined}
      options={[{ value: "headlines", label: "Headlines", disabled: c.disabled }, { value: "bullets", label: "Bullets" }, { value: "full", label: "Full text", disabled: c.disabled }]} />} />
    <Matrix title="Subject card with artwork" render={c => <SubjectCard href="#components" onClick={e => e.preventDefault()} title="Lighthouse Bakery" meta="7 topics" artwork="stack" forceState={c.force} disabled={c.disabled} className="dp-mini-card" />} />
    <Matrix title="List row" render={c => <ListRow href="#components" onClick={e => e.preventDefault()} title="Sourdough twice a day" sub="Bakery · Products" time="8 min" symbol={<Layers />} forceState={c.force} disabled={c.disabled} className="dp-mini-row" />} />
    <Matrix title="Citation marker" render={c => c.disabled ? <span className="fm-meta">—</span> : <p className="fm-body">Opens at seven<Citation n={1} source="Owner notes, March" onClick={() => undefined} forceState={c.force} /></p>} />
    <Matrix title="Notification item" render={c => c.disabled ? <span className="fm-meta">—</span> : <NotificationItem href="#components" onClick={e => e.preventDefault()} title="3 changes to review" context="Lighthouse Bakery" time="2 min" forceState={c.force} read={c.force === "active"} className="dp-mini-row" />} />

    <div className="dp-specimens">
      <figure className="dp-specimen"><figcaption className="fm-eyebrow">Review bar</figcaption>
        <ReviewBar position={review} total={12} onPrev={() => setReview(r => Math.max(1, r - 1))} onNext={() => setReview(r => Math.min(12, r + 1))} onClose={() => setReview(1)} /></figure>
      <figure className="dp-specimen"><figcaption className="fm-eyebrow">Before / after</figcaption><Diff before={sample.reviews[1].before} after={sample.reviews[1].after} /></figure>
      <figure className="dp-specimen"><figcaption className="fm-eyebrow">Evidence card</figcaption><EvidenceCard quote={sample.reviews[1].quote} position={sample.reviews[1].position} source={{ label: "Owner notes", href: "#components" }} /></figure>
      <figure className="dp-specimen"><figcaption className="fm-eyebrow">Dialog</figcaption>
        <div><FormButton onClick={() => setDialog(true)}>Rename subject</FormButton></div>
        <FormDialog open={dialog} onOpenChange={setDialog} title="Rename subject" description="The new name shows everywhere the subject appears." initialFocus={name}
          actions={<><FormButton variant="ghost" onClick={() => setDialog(false)}>Cancel</FormButton><FormButton variant="primary" onClick={() => { setDialog(false); show("Subject renamed"); }}>Save</FormButton></>}>
          <label className="dp-field"><span className="fm-eyebrow">Name</span><input ref={name} defaultValue="Lighthouse Bakery" /></label>
        </FormDialog></figure>
      <figure className="dp-specimen"><figcaption className="fm-eyebrow">Toast</figcaption>
        <div className="dp-row"><FormButton icon={<Trash2 aria-hidden="true" />} onClick={confirmToast}>Archive subject</FormButton></div>
        <FormToastRegion inline toast={{ id: 0, text: "Change kept", action: { label: "Undo", onClick: () => undefined } }} onDismiss={() => undefined} />
        <FormToastRegion toast={toast} onDismiss={dismiss} onHold={hold} onRelease={release} /></figure>
      <figure className="dp-specimen"><figcaption className="fm-eyebrow">Empty state</figcaption>
        <EmptyState title="No subjects yet" artwork="arch" action={<FormButton variant="primary" icon={<Plus aria-hidden="true" />}>Add subject</FormButton>}>
          Add a subject to collect what the team knows about it, with sources.</EmptyState></figure>
      <figure className="dp-specimen"><figcaption className="fm-eyebrow">Icon buttons</figcaption>
        <div className="dp-row"><FormButton size="icon" aria-label="Search" icon={<Search aria-hidden="true" />} /><FormButton size="icon" aria-label="Notifications" icon={<Bell aria-hidden="true" />} /><FormButton size="icon" disabled aria-label="Notifications, disabled" icon={<Bell aria-hidden="true" />} /></div></figure>
    </div>
  </div>;
}

/* ---------------- Screens ---------------- */

function DeviceFrame({ width, height, label, children }: { width: number; height: number; label: string; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = outer.current; if (!el) return;
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1, entry.contentRect.width / width)));
    ro.observe(el); return () => ro.disconnect();
  }, [width]);
  return <figure className="dp-device">
    <figcaption className="fm-meta">{label} · {width} px</figcaption>
    <div ref={outer} className="dp-device-outer" style={{ height: scale ? height * scale : undefined, aspectRatio: scale ? undefined : `${width} / ${height}` }}>
      <div className="dp-device-screen fm-frame" style={{ width, height, transform: `scale(${scale || 0.0001})` }}
        role="region" aria-label={`${label} preview`} tabIndex={0}>{children}</div>
    </div>
  </figure>;
}

function Screens() {
  const [screen, setScreen] = useState<"home" | "subject" | "review">("home");
  const view = screen === "home" ? <HomeScreen /> : screen === "subject" ? <SubjectScreen /> : <ReviewScreen />;
  return <div className="dp-screens">
    <SegmentedControl label="Screen" value={screen} onChange={setScreen}
      options={[{ value: "home", label: "Knowledge home" }, { value: "subject", label: "Subject page" }, { value: "review", label: "In-place review" }]} />
    <div className="dp-devices">
      <DeviceFrame width={1280} height={820} label="Desktop">{view}</DeviceFrame>
      <div className="dp-devices-small">
        <DeviceFrame width={820} height={1180} label="Tablet">{view}</DeviceFrame>
        <DeviceFrame width={390} height={844} label="Phone">{view}</DeviceFrame>
      </div>
    </div>
  </div>;
}
