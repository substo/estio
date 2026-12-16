import React from "react";
import PageWrapper from "@/components/wrapper/page-wrapper";
import { FormScope } from "@/components/form";

export const metadata = {
    title: "Terms of Service | Estio",
    description: "Terms of Service for Estio and associated services.",
};

export default function TermsOfServicePage() {
    return (
        <FormScope>
        <PageWrapper>
            <div className="fm-page fm-width-form py-10">
                <header className="grid gap-1">
                    <h1 className="fm-title fm-title--compact">Terms of Service</h1>
                    <p className="fm-meta">Effective Date: December 26, 2025</p>
                </header>
                <div className="fm-legal">
                        <section>
                            <h2 className="fm-h2">
                                1. Acceptance of Terms
                            </h2>
                            <p>
                                By accessing or using the Estio application ("App"), accessible from{" "}
                                <code >
                                    estio.co
                                </code>
                                , you agree to be bound by these Terms of Service ("Terms"). If
                                you disagree with any part of these terms, you may not access the
                                service.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                2. Description of Service
                            </h2>
                            <p>
                                Estio provides a Real Estate Marketplace solution integrated with
                                GoHighLevel (GHL) to facilitate property listings, lead
                                management, and customer relationship management for real estate
                                professionals.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                3. User Accounts and Security
                            </h2>
                            <ul>
                                <li>
                                    <strong>Account Creation:</strong> You may register for an
                                    account using your email or Google Account ("Google Login"). You
                                    agree to provide accurate and complete information.
                                </li>
                                <li>
                                    <strong>Google Auth:</strong> By using Google Login, you acknowledge
                                    that your authentication is handled by Google and Clerk. You are
                                    responsible for maintaining the security of your Google Account.
                                </li>
                                <li>
                                    <strong>Security:</strong> You are responsible for maintaining
                                    the confidentiality of your account credentials and for all
                                    activities that occur under your account. You must notify us
                                    immediately of any unauthorized use.
                                </li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                4. Google OAuth and Data Usage
                            </h2>
                            <ul>
                                <li>
                                    <strong>Limited Use:</strong> Our use of information received
                                    from Google APIs will adhere to the{" "}
                                    <a
                                        href="https://developers.google.com/terms/api-services-user-data-policy"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="fm-link"
                                    >
                                        Google API Services User Data Policy
                                    </a>
                                    , including the Limited Use requirements.
                                </li>
                                <li>
                                    <strong>Permissions:</strong> We request only the necessary
                                    permissions (e.g., email, profile) to provide our services and
                                    authenticate you. We do not sell your personal Google user data.
                                </li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                5. Third-Party Integrations
                            </h2>
                            <ul>
                                <li>
                                    <strong>GoHighLevel (GHL):</strong> Our App integrates with
                                    GoHighLevel. By using our services, you grant us permission to
                                    share relevant data (such as leads and contact info) with your
                                    GHL account to facilitate CRM functionality.
                                </li>
                                <li>
                                    <strong>Disclaimer:</strong> GoHighLevel is a third-party
                                    service provider. We are not responsible for the availability,
                                    performance, or terms of GoHighLevel. Your use of GHL is subject
                                    to their independent terms and policies.
                                </li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                6. User Responsibilities
                            </h2>
                            <ul>
                                <li>
                                    <strong>Real Estate Compliance:</strong> You represent that you
                                    are authorized to list properties and that your content complies
                                    with all applicable real estate laws, fair housing regulations,
                                    and advertising standards in your jurisdiction.
                                </li>
                                <li>
                                    <strong>Prohibited Conduct:</strong> You agree not to use the
                                    App for any illegal purpose, to harass others, or to reverse
                                    engineer our software.
                                </li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                7. Intellectual Property
                            </h2>
                            <p>
                                The App and its original content (excluding content provided by
                                you or other users) are and will remain the exclusive property of
                                Estio and its licensors.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                8. Termination
                            </h2>
                            <p>
                                We may terminate or suspend your account immediately, without
                                prior notice or liability, for any reason whatsoever, including
                                without limitation if you breach the Terms.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                9. Limitation of Liability
                            </h2>
                            <p>
                                In no event shall Estio, nor its directors, employees, or partners,
                                be liable for any indirect, incidental, special, consequential or
                                punitive damages, including without limitation, loss of profits,
                                data, use, goodwill, or other intangible losses, resulting from
                                your access to or use of or inability to access or use the
                                Service.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                10. "As Is" and "As Available" Disclaimer
                            </h2>
                            <p>
                                The Service is provided on an "AS IS" and "AS AVAILABLE" basis.
                                The Service is provided without warranties of any kind, whether
                                express or implied.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                11. Governing Law
                            </h2>
                            <p>
                                These Terms shall be governed and construed in accordance with the
                                laws of [Your Jurisdiction], without regard to its conflict of law
                                provisions.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                12. Changes to Terms
                            </h2>
                            <p>
                                We reserve the right, at our sole discretion, to modify or replace
                                these Terms at any time. What constitutes a material change will
                                be determined at our sole discretion.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                13. Contact Us
                            </h2>
                            <p>
                                If you have any questions about these Terms, please contact us via
                                the support channels within the application.
                            </p>
                        </section>
                </div>
            </div>
        </PageWrapper>
        </FormScope>
    );
}
