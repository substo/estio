import Link from "next/link";
import { FormButtonLink, FormPage, FormScope } from "@/components/form";

export default function SupportPage() {
    return (
        <FormScope>
            <FormPage width="narrow" frame={false} className="py-10">
                <header className="grid gap-1">
                    <h1 className="fm-title fm-title--compact">Estio support</h1>
                    <p className="fm-body">Help with setup, your account and the GoHighLevel connection.</p>
                </header>

                <section className="fm-panel mt-6" aria-labelledby="support-email">
                    <h2 id="support-email" className="fm-h3">Email</h2>
                    <div>
                        <FormButtonLink variant="primary" href="mailto:support@estio.co">
                            support@estio.co
                        </FormButtonLink>
                    </div>
                    <p className="fm-meta">We reply within one working day, Monday to Friday, 9:00–17:00 GMT.</p>
                </section>

                <p className="fm-meta mt-6">
                    Policies:{" "}
                    <Link href="/privacy-policy" className="fm-link">Privacy policy</Link>
                    {" · "}
                    <Link href="/terms-of-service" className="fm-link">Terms of service</Link>
                </p>
            </FormPage>
        </FormScope>
    );
}
