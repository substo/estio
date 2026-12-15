import { FormButtonLink } from "@/components/form/button";

/** The Estio landing hero. Copy follows docs/how-the-app-works.md: a CRM for real estate, AI on the customer's own machine first. */
export default function HeroSection() {
    return (
        <section className="fm-page items-center justify-items-center py-16 text-center sm:py-24" aria-labelledby="landing-title">
            <h1 id="landing-title" className="fm-title max-w-[18ch]">The CRM built for real estate teams</h1>
            <p className="fm-lead mx-auto text-center">
                Contacts, conversations, properties, viewings and your website in one place. AI helps with the busywork and runs on your own computer and subscriptions first.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
                <FormButtonLink variant="primary" href="/dashboard">Open Estio</FormButtonLink>
                <FormButtonLink variant="secondary" href="/marketing">See what it does</FormButtonLink>
            </div>
        </section>
    )
}
