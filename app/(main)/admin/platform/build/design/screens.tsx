"use client";

import { useState } from "react";
import { BookOpen, Layers, ListFilter, MessageCircle, Plus, SlidersHorizontal, Sparkles } from "lucide-react";
import {
  Chip, ChipGroup, Citation, Diff, EvidenceCard, FormButton, ListRow, OutlineRail, ReviewBar, SearchField, SegmentedControl,
  StatementBlock, SubjectArtwork, SubjectCard, type RailGroup,
} from "@/components/form";

/** Fictional sample data. No real customer, subject or source appears on the Design page. */
export const sample = {
  subjects: [
    { id: "bakery", title: "Lighthouse Bakery", meta: "7 topics · 5 sources", artwork: "stack" as const },
    { id: "tours", title: "Coastal walking tours", meta: "5 topics · 9 sources", artwork: "arch" as const },
  ],
  changes: [
    { id: "c1", title: "Sourdough is baked twice a day in summer.", sub: "Lighthouse Bakery · Opening hours", time: "8 min ago", icon: "layers" },
    { id: "c2", title: "Groups above twelve need a second guide.", sub: "Coastal walking tours · Safety", time: "1 hr ago", icon: "chat" },
    { id: "c3", title: "Gift cards can be used online and in the shop.", sub: "Lighthouse Bakery · Payments", time: "Yesterday", icon: "layers" },
  ],
  statements: [
    { topic: "Opening hours", headline: "The shop opens at seven every day except Monday.", cite: 1, bullets: [
      { label: "Summer hours", text: "From June to August the shop stays open until eight." },
      { label: "Holidays", text: "Public holidays follow the Sunday timetable." },
    ] },
    { topic: "Products", headline: "Sourdough is baked twice a day in summer.", cite: 2, bullets: [
      { label: "Morning bake", text: "The first loaves are ready at half past six." },
      { label: "Afternoon bake", text: "A second bake starts at two when demand is high." },
    ] },
  ],
  sources: ["Owner notes, March", "Staff handbook, page 4"],
  reviews: [
    { topic: "Payments", headline: "Which cards does the shop accept?", reason: "A new staff note says gift cards now work online.",
      before: "Gift cards can be used in the shop only. Cards and cash are accepted at the till.",
      after: "Gift cards can be used online and in the shop. Cards and cash are accepted at the till.",
      quote: "From next week gift cards work on the website too, same balance as in the shop.", position: "Staff note · paragraph 2 · owner" },
    { topic: "Opening hours", headline: "When does the shop close in summer?", reason: "The summer timetable was extended by an hour.",
      before: "From June to August the shop stays open until seven.",
      after: "From June to August the shop stays open until eight.",
      quote: "Summer closing moves to eight this year, starting the first of June.", position: "Owner notes · line 14 · owner" },
    { topic: "Products", headline: "How often is sourdough baked?", reason: "The afternoon bake is now part of the summer routine.",
      before: "Sourdough is baked once a day.",
      after: "Sourdough is baked twice a day in summer.",
      quote: "In summer we add a second sourdough bake at two.", position: "Staff handbook · page 4 · manager" },
  ],
};

const rail = (current: string, marked?: string): RailGroup[] => [
  { items: [{ id: "overview", label: "Overview", icon: <BookOpen aria-hidden="true" />, current: current === "overview" }] },
  { label: "Shop", items: ["Opening hours", "Payments"].map(t => ({ id: t, label: t, current: current === t, marked: marked === t })) },
  { label: "Bakery", items: ["Products", "Suppliers"].map(t => ({ id: t, label: t, current: current === t, marked: marked === t })) },
];

function SubjectBar({ tab }: { tab: "review" | "overview" }) {
  return <div className="fm-subject-bar fm-split">
    <nav aria-label="Breadcrumb" className="fm-crumbs"><a href="#knowledge" onClick={e => e.preventDefault()}>Knowledge</a><span aria-hidden="true">/</span><span aria-current="page">Lighthouse Bakery</span></nav>
    <nav aria-label="Subject" className="fm-tabs">
      {tab === "overview" && <a className="fm-tab" aria-current="page" href="#review" onClick={e => e.preventDefault()}>Review · 3</a>}
      {["Sources", "History", "Publish"].map(t => <a key={t} className="fm-tab" href={`#${t}`} onClick={e => e.preventDefault()}>{t}</a>)}
    </nav>
  </div>;
}

export function HomeScreen() {
  return <div className="fm-page">
    <div className="fm-page-head">
      <h1 className="fm-title">Knowledge</h1>
      <FormButton icon={<Plus aria-hidden="true" />}>Add subject</FormButton>
    </div>
    <div className="fm-toolbar">
      <SearchField label="Search knowledge" placeholder="Search knowledge" showHint />
      <FormButton size="icon" aria-label="List view" icon={<ListFilter aria-hidden="true" />} />
      <FormButton size="icon" aria-label="Filters" icon={<SlidersHorizontal aria-hidden="true" />} />
    </div>
    <div className="fm-cards">
      {sample.subjects.map(s => <SubjectCard key={s.id} href={`#${s.id}`} onClick={e => e.preventDefault()} title={s.title} meta={s.meta} artwork={s.artwork} />)}
    </div>
    <section aria-label="Latest changes">
      <div className="fm-split" style={{ marginBottom: "0.4rem" }}><h2 className="fm-h2">Latest changes</h2><a className="fm-link" href="#all" onClick={e => e.preventDefault()}>See all</a></div>
      <div className="fm-list">
        {sample.changes.map(c => <ListRow key={c.id} href={`#${c.id}`} onClick={e => e.preventDefault()} title={c.title} sub={c.sub} time={c.time}
          symbol={c.icon === "chat" ? <MessageCircle /> : <Layers />} />)}
      </div>
    </section>
  </div>;
}

export function SubjectScreen() {
  const [level, setLevel] = useState<"headlines" | "bullets" | "full">("bullets");
  const [filter, setFilter] = useState("All");
  return <>
    <SubjectBar tab="overview" />
    <div className="fm-subject">
      <OutlineRail label="Topics" groups={rail("overview")} />
      <div className="fm-subject-main">
        <div className="fm-topichead">
          <div style={{ display: "grid", gap: "0.6rem" }}>
            <h1 className="fm-title">Lighthouse Bakery</h1>
            <p className="fm-lead">A harbour bakery with a shop, a summer timetable and two daily bakes.
              <Citation n={1} source={sample.sources[0]} onClick={() => undefined} /><Citation n={2} source={sample.sources[1]} onClick={() => undefined} /></p>
          </div>
          <SubjectArtwork name="stack" size={142} />
        </div>
        <ChipGroup label="Category">
          {["All", "Features", "Decisions", "Limitations"].map(c => <Chip key={c} selected={filter === c} onClick={() => setFilter(c)}>{c}</Chip>)}
        </ChipGroup>
        <div className="fm-split">
          <p className="fm-eyebrow">6 statements</p>
          <SegmentedControl label="Reading level" value={level} onChange={setLevel}
            options={[{ value: "headlines", label: "Headlines" }, { value: "bullets", label: "Bullets" }, { value: "full", label: "Full text" }]} />
        </div>
        <div>
          {sample.statements.map(s => <StatementBlock key={s.headline} topic={s.topic}
            headline={<>{s.headline}<Citation n={s.cite} source={sample.sources[s.cite - 1]} onClick={() => undefined} /></>}
            bullets={level === "headlines" ? undefined : s.bullets}
            links={<><FormButton variant="link" size="sm">History</FormButton><FormButton variant="link" size="sm">Full text</FormButton></>} />)}
        </div>
      </div>
    </div>
  </>;
}

export function ReviewScreen() {
  const [index, setIndex] = useState(0), [direction, setDirection] = useState<"next" | "prev">("next");
  const item = sample.reviews[index];
  const go = (step: 1 | -1) => { setDirection(step > 0 ? "next" : "prev"); setIndex(i => Math.min(sample.reviews.length - 1, Math.max(0, i + step))); };
  return <>
    <SubjectBar tab="review" />
    <div className="fm-subject">
      <OutlineRail label="Topics" groups={rail(item.topic, item.topic)} />
      <div className="fm-subject-main">
        <ReviewBar position={index + 1} total={sample.reviews.length} onPrev={() => go(-1)} onNext={() => go(1)} onClose={() => undefined} />
        <div key={index} className="fm-slide" data-direction={direction} style={{ display: "grid", gap: "0.9rem" }}>
          <div style={{ display: "grid", gap: "0.3rem" }}>
            <p className="fm-eyebrow">Lighthouse Bakery / {item.topic} · Proposed revision</p>
            <h2 className="fm-h3" style={{ fontSize: "var(--form-text-h3)" }}>{item.headline}</h2>
            <p className="fm-meta">{item.reason}</p>
          </div>
          <Diff before={item.before} after={item.after} />
          <EvidenceCard quote={item.quote} position={item.position} source={{ label: "Open source", href: "#source" }} />
          <div className="fm-decision">
            <FormButton variant="primary" shortcut="K">Keep</FormButton>
            <FormButton variant="surface" shortcut="E">Edit</FormButton>
            <FormButton variant="surface" shortcut="S">Skip</FormButton>
            <FormButton icon={<Sparkles aria-hidden="true" />}>Discuss with AI</FormButton>
          </div>
        </div>
      </div>
    </div>
  </>;
}
