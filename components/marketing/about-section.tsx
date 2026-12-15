import Link from "next/link";
import { APP_NAME } from "../app-logo";

export function AboutSection() {
    return (
        <section className="fm-page" aria-labelledby="about-title">
            <h2 id="about-title" className="fm-h2">About {APP_NAME}</h2>
            <p className="fm-lead">
                {APP_NAME} is a CRM for real estate agencies. Your team works from one place for contacts, messages, listings, viewings and the public website.
            </p>
            <p className="fm-lead">
                AI is built in. It uses your own computer and the subscriptions you already pay for first. It uses a paid service only when you turn that on.
            </p>
            <div className="fm-split mt-4">
                <span className="fm-meta">&copy; {new Date().getFullYear()} {APP_NAME}. All rights reserved.</span>
                <nav aria-label="Legal" className="flex gap-4">
                    <Link href="/privacy-policy" className="fm-link">Privacy Policy</Link>
                    <Link href="/terms-of-service" className="fm-link">Terms of Service</Link>
                </nav>
            </div>
        </section>
    );
}
