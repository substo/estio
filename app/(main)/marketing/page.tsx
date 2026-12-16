import type { Metadata } from "next";
import { Globe, MessagesSquare, PenTool, Sparkles, type LucideIcon } from "lucide-react";
import PageWrapper from "@/components/wrapper/page-wrapper";
import { FormScope } from "@/components/form";
import { FormButtonLink } from "@/components/form/button";

export const metadata: Metadata = {
  title: "Estio - What it does",
  description: "See how Estio brings listings, conversations, AI help and your website together for real estate teams.",
};

const sections: { title: string; icon: LucideIcon; text: string; points: string[] }[] = [
  {
    title: "Import listings from a link or pasted text",
    icon: Sparkles,
    text: "Paste a listing's web address or its text. Estio reads it with AI, fills in the details and shows you a draft to check. Nothing is saved as final until you review it.",
    points: ["Price, size, rooms and features in one draft", "You edit the draft before it joins your inventory", "Feed listings wait in an inbox until you approve them"],
  },
  {
    title: "Build your website from the same data",
    icon: Globe,
    text: "Publish your own property website with pages, a blog, menus and a theme. Show your listings without typing them twice.",
    points: ["Choose and order the sections of your home page", "Rebuild a page you already have from its web address", "Use your own domain"],
  },
  {
    title: "Write in your own voice",
    icon: PenTool,
    text: "Give Estio a short description of your tone. AI drafts property descriptions and page text in that voice. You decide what to publish.",
    points: ["A brand voice you can change for one page", "Drafts, not auto-published text"],
  },
  {
    title: "Talk to clients in one inbox",
    icon: MessagesSquare,
    text: "Keep contacts, conversations and viewings together. Every message sits next to the person and the property it is about.",
    points: ["WhatsApp and other channels in one list", "Viewings with live translation and notes", "Owners, buyers and companies linked to properties"],
  },
];

export default function MarketingPage() {
  return (
    <FormScope>
      <PageWrapper>
        <div className="flex w-full flex-col items-stretch">
          <section className="fm-page items-center justify-items-center py-16 text-center sm:py-20" aria-labelledby="marketing-title">
            <h1 id="marketing-title" className="fm-title max-w-[20ch]">What Estio does</h1>
            <p className="fm-lead mx-auto text-center">
              Estio is a CRM for real estate teams. It handles the busywork around listings, clients and your website, and AI helps where it saves time.
            </p>
            <FormButtonLink variant="primary" href="/dashboard">Open Estio</FormButtonLink>
          </section>

          <section className="fm-page" aria-label="Features">
            <ul className="grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2">
              {sections.map(({ title, icon: Icon, text, points }, index) => (
                <li key={title} className="fm-enter" style={{ "--i": index } as React.CSSProperties}>
                  <div className="fm-tile" style={{ height: "100%" }}>
                    <span className="fm-row-symbol" aria-hidden="true"><Icon /></span>
                    <h2 className="fm-h3">{title}</h2>
                    <p className="fm-body">{text}</p>
                    <ul className="fm-body" style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.2rem" }}>
                      {points.map((point) => <li key={point}>{point}</li>)}
                    </ul>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="fm-page items-center justify-items-center pb-16 text-center" aria-labelledby="marketing-end">
            <h2 id="marketing-end" className="fm-h2">Send SMS from your own phone</h2>
            <p className="fm-lead mx-auto text-center">
              Estio can send and receive SMS through an Android phone and SIM card that you own. <a className="fm-link" href="/sim-relay">Read about SIM Relay</a>.
            </p>
          </section>
        </div>
      </PageWrapper>
    </FormScope>
  );
}
