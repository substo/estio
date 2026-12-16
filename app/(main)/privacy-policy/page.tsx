import React from "react";
import PageWrapper from "@/components/wrapper/page-wrapper";
import { FormScope } from "@/components/form";

export const metadata = {
    title: "Privacy Policy | Estio",
    description: "Privacy Policy for Estio and associated services.",
};

export default function PrivacyPolicyPage() {
    return (
        <FormScope>
        <PageWrapper>
            <div className="fm-page fm-width-form py-10">
                <header className="grid gap-1">
                    <h1 className="fm-title fm-title--compact">Privacy Policy</h1>
                    <p className="fm-meta">Effective Date: December 26, 2025</p>
                </header>
                <div className="fm-legal">
                        <section>
                            <h2 className="fm-h2">
                                1. Introduction
                            </h2>
                            <p>
                                Welcome to Estio (&quot;we,&quot; &quot;us,&quot; or &quot;our&quot;). This Privacy Policy
                                explains how we collect, use, disclose, and safeguard your
                                information when you visit our application, accessible from{" "}
                                <code >
                                    estio.co
                                </code>
                                . Please read this privacy policy carefully.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                2. Information We Collect
                            </h2>
                            <ul>
                                <li>
                                    <strong>Personal Data:</strong> When you register using Google
                                    Login, we receive your email address, name, and profile picture
                                    from Google.
                                </li>
                                <li>
                                    <strong>Usage Data:</strong> We may collect information about
                                    how you access and use the application, including your IP
                                    address, browser type, and pages visited.
                                </li>
                                <li>
                                    <strong>Analytics and Attribution Data:</strong> We use first-party
                                    analytics to understand visitors, sessions, property views,
                                    searches, favorites, inquiries, traffic sources, campaign
                                    parameters, referring pages, device information, and approximate
                                    location derived from request metadata. This helps us measure
                                    listing performance and improve the service.
                                </li>
                                <li>
                                    <strong>Property Data:</strong> If you are a real estate agent,
                                    we collect property listing information you provide.
                                </li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                3. How We Use Your Information
                            </h2>
                            <ul>
                                <li>To provide and maintain our service</li>
                                <li>To authenticate your identity via Google Login</li>
                                <li>To communicate with you about your account</li>
                                <li>To sync data with GoHighLevel CRM on your behalf</li>
                                <li>To improve our services</li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                4. Google User Data
                            </h2>
                            <p >
                                Our use of information received from Google APIs adheres to the{" "}
                                <a
                                    href="https://developers.google.com/terms/api-services-user-data-policy"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="fm-link"
                                >
                                    Google API Services User Data Policy
                                </a>
                                , including the Limited Use requirements. Specifically:
                            </p>
                            <ul>
                                <li>
                                    We only request access to your Google account information
                                    (email, name, profile picture) for authentication purposes.
                                </li>
                                <li>
                                    We do not use Google user data for advertising or to serve ads.
                                </li>
                                <li>
                                    We do not sell your Google user data to third parties.
                                </li>
                                <li>
                                    We do not use Google user data to determine creditworthiness or
                                    for lending purposes.
                                </li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                5. Third-Party Services
                            </h2>
                            <p >
                                We share your data with the following third-party services:
                            </p>
                            <ul>
                                <li>
                                    <strong>Clerk:</strong> For authentication and user management.
                                </li>
                                <li>
                                    <strong>GoHighLevel (GHL):</strong> For CRM integration and lead
                                    management.
                                </li>
                                <li>
                                    <strong>Cloudflare:</strong> For media hosting and CDN services.
                                </li>
                            </ul>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                6. Data Security
                            </h2>
                            <p>
                                We use administrative, technical, and physical security measures
                                to protect your personal information. However, no electronic
                                transmission or storage of information can be guaranteed to be
                                100% secure.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                7. Data Retention
                            </h2>
                            <p>
                                We will retain your information for as long as your account is
                                active or as needed to provide you services. You may request
                                deletion of your account and associated data at any time.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                8. Your Rights
                            </h2>
                            <p>
                                Depending on your location, you may have rights regarding your
                                personal data, including the right to access, correct, or delete
                                your information. To exercise these rights, please contact us.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                9. Changes to This Policy
                            </h2>
                            <p>
                                We may update this Privacy Policy from time to time. We will
                                notify you of any changes by posting the new Privacy Policy on
                                this page and updating the &quot;Effective Date&quot; above.
                            </p>
                        </section>

                        <section>
                            <h2 className="fm-h2">
                                10. Contact Us
                            </h2>
                            <p>
                                If you have any questions about this Privacy Policy, please
                                contact us via the support channels within the application.
                            </p>
                        </section>
                </div>
            </div>
        </PageWrapper>
        </FormScope>
    );
}
