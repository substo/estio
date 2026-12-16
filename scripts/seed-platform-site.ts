/**
 * Seeds a public site (estio.co or substo.com) into the platform Location's website builder.
 *
 *   npx tsx scripts/seed-platform-site.ts                       # estio dry run (default): reads, prints, writes nothing
 *   npx tsx scripts/seed-platform-site.ts --apply               # estio: writes pages, home sections and navigation
 *   npx tsx scripts/seed-platform-site.ts --realm substo        # substo dry run
 *   npx tsx scripts/seed-platform-site.ts --realm substo --apply # substo: marks the Location, writes home and navigation
 *
 * Estio target: the one Location with isPlatformMaster = true and authRealm = 'estio' (see getSiteConfig).
 * Substo target: the one Location named "Substo" with authRealm = 'substo'. It is marked isPlatformMaster, gets
 * websiteSlug "substo" (the reserved slug served at the root of substo.com) and is published.
 * Writes use the builder's own data: ContentPage rows in the shape the page editor saves (one "text" block plus the
 * same HTML in `content`) and `saveWebsiteLayout` for the home sections and navigation. Idempotent: pages upsert by
 * (locationId, slug); a page or home layout that a person has edited since the seed is skipped and reported.
 * Never prints the database URL.
 */
import db from "../lib/db";
import { getWebsiteSettings, saveWebsiteLayout } from "../lib/website/settings-service";

const APPLY = process.argv.includes("--apply");
const realmArg = process.argv.indexOf("--realm");
const REALM = realmArg >= 0 ? process.argv[realmArg + 1] : "estio";
if (REALM !== "estio" && REALM !== "substo") { console.error(`Unknown --realm "${REALM}". Use estio or substo.`); process.exit(1); }
const EDIT_GRACE_MS = 60_000;

type SeedPage = { slug: string; title: string; metaTitle: string; metaDescription: string; html: string };

const effective = "<p><em>Effective Date: December 26, 2025</em></p>";
const googlePolicy = `<a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>`;

const PAGES: SeedPage[] = [
    {
        slug: "privacy-policy",
        title: "Privacy Policy",
        metaTitle: "Privacy Policy",
        metaDescription: "Privacy Policy for Estio and associated services.",
        html: `<h1>Privacy Policy</h1>
${effective}
<h2>1. Introduction</h2>
<p>Welcome to Estio ("we," "us," or "our"). This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you visit our application, accessible from <code>estio.co</code>. Please read this privacy policy carefully.</p>
<h2>2. Information We Collect</h2>
<ul>
<li><strong>Personal Data:</strong> When you register using Google Login, we receive your email address, name, and profile picture from Google.</li>
<li><strong>Usage Data:</strong> We may collect information about how you access and use the application, including your IP address, browser type, and pages visited.</li>
<li><strong>Analytics and Attribution Data:</strong> We use first-party analytics to understand visitors, sessions, property views, searches, favorites, inquiries, traffic sources, campaign parameters, referring pages, device information, and approximate location derived from request metadata. This helps us measure listing performance and improve the service.</li>
<li><strong>Property Data:</strong> If you are a real estate agent, we collect property listing information you provide.</li>
</ul>
<h2>3. How We Use Your Information</h2>
<ul>
<li>To provide and maintain our service</li>
<li>To authenticate your identity via Google Login</li>
<li>To communicate with you about your account</li>
<li>To sync data with GoHighLevel CRM on your behalf</li>
<li>To improve our services</li>
</ul>
<h2>4. Google User Data</h2>
<p>Our use of information received from Google APIs adheres to the ${googlePolicy}, including the Limited Use requirements. Specifically:</p>
<ul>
<li>We only request access to your Google account information (email, name, profile picture) for authentication purposes.</li>
<li>We do not use Google user data for advertising or to serve ads.</li>
<li>We do not sell your Google user data to third parties.</li>
<li>We do not use Google user data to determine creditworthiness or for lending purposes.</li>
</ul>
<h2>5. Third-Party Services</h2>
<p>We share your data with the following third-party services:</p>
<ul>
<li><strong>Clerk:</strong> For authentication and user management.</li>
<li><strong>GoHighLevel (GHL):</strong> For CRM integration and lead management.</li>
<li><strong>Cloudflare:</strong> For media hosting and CDN services.</li>
</ul>
<h2>6. Data Security</h2>
<p>We use administrative, technical, and physical security measures to protect your personal information. However, no electronic transmission or storage of information can be guaranteed to be 100% secure.</p>
<h2>7. Data Retention</h2>
<p>We will retain your information for as long as your account is active or as needed to provide you services. You may request deletion of your account and associated data at any time.</p>
<h2>8. Your Rights</h2>
<p>Depending on your location, you may have rights regarding your personal data, including the right to access, correct, or delete your information. To exercise these rights, please contact us.</p>
<h2>9. Changes to This Policy</h2>
<p>We may update this Privacy Policy from time to time. We will notify you of any changes by posting the new Privacy Policy on this page and updating the "Effective Date" above.</p>
<h2>10. Contact Us</h2>
<p>If you have any questions about this Privacy Policy, please contact us via the support channels within the application.</p>`,
    },
    {
        slug: "terms-of-service",
        title: "Terms of Service",
        metaTitle: "Terms of Service",
        metaDescription: "Terms of Service for Estio and associated services.",
        html: `<h1>Terms of Service</h1>
${effective}
<h2>1. Acceptance of Terms</h2>
<p>By accessing or using the Estio application ("App"), accessible from <code>estio.co</code>, you agree to be bound by these Terms of Service ("Terms"). If you disagree with any part of these terms, you may not access the service.</p>
<h2>2. Description of Service</h2>
<p>Estio provides a Real Estate Marketplace solution integrated with GoHighLevel (GHL) to facilitate property listings, lead management, and customer relationship management for real estate professionals.</p>
<h2>3. User Accounts and Security</h2>
<ul>
<li><strong>Account Creation:</strong> You may register for an account using your email or Google Account ("Google Login"). You agree to provide accurate and complete information.</li>
<li><strong>Google Auth:</strong> By using Google Login, you acknowledge that your authentication is handled by Google and Clerk. You are responsible for maintaining the security of your Google Account.</li>
<li><strong>Security:</strong> You are responsible for maintaining the confidentiality of your account credentials and for all activities that occur under your account. You must notify us immediately of any unauthorized use.</li>
</ul>
<h2>4. Google OAuth and Data Usage</h2>
<ul>
<li><strong>Limited Use:</strong> Our use of information received from Google APIs will adhere to the ${googlePolicy}, including the Limited Use requirements.</li>
<li><strong>Permissions:</strong> We request only the necessary permissions (e.g., email, profile) to provide our services and authenticate you. We do not sell your personal Google user data.</li>
</ul>
<h2>5. Third-Party Integrations</h2>
<ul>
<li><strong>GoHighLevel (GHL):</strong> Our App integrates with GoHighLevel. By using our services, you grant us permission to share relevant data (such as leads and contact info) with your GHL account to facilitate CRM functionality.</li>
<li><strong>Disclaimer:</strong> GoHighLevel is a third-party service provider. We are not responsible for the availability, performance, or terms of GoHighLevel. Your use of GHL is subject to their independent terms and policies.</li>
</ul>
<h2>6. User Responsibilities</h2>
<ul>
<li><strong>Real Estate Compliance:</strong> You represent that you are authorized to list properties and that your content complies with all applicable real estate laws, fair housing regulations, and advertising standards in your jurisdiction.</li>
<li><strong>Prohibited Conduct:</strong> You agree not to use the App for any illegal purpose, to harass others, or to reverse engineer our software.</li>
</ul>
<h2>7. Intellectual Property</h2>
<p>The App and its original content (excluding content provided by you or other users) are and will remain the exclusive property of Estio and its licensors.</p>
<h2>8. Termination</h2>
<p>We may terminate or suspend your account immediately, without prior notice or liability, for any reason whatsoever, including without limitation if you breach the Terms.</p>
<h2>9. Limitation of Liability</h2>
<p>In no event shall Estio, nor its directors, employees, or partners, be liable for any indirect, incidental, special, consequential or punitive damages, including without limitation, loss of profits, data, use, goodwill, or other intangible losses, resulting from your access to or use of or inability to access or use the Service.</p>
<h2>10. "As Is" and "As Available" Disclaimer</h2>
<p>The Service is provided on an "AS IS" and "AS AVAILABLE" basis. The Service is provided without warranties of any kind, whether express or implied.</p>
<h2>11. Governing Law</h2>
<p>These Terms shall be governed and construed in accordance with the laws of [Your Jurisdiction], without regard to its conflict of law provisions.</p>
<h2>12. Changes to Terms</h2>
<p>We reserve the right, at our sole discretion, to modify or replace these Terms at any time. What constitutes a material change will be determined at our sole discretion.</p>
<h2>13. Contact Us</h2>
<p>If you have any questions about these Terms, please contact us via the support channels within the application.</p>`,
    },
    {
        slug: "support",
        title: "Support",
        metaTitle: "Support",
        metaDescription: "Get help with Estio - The AI Real Estate Engine.",
        html: `<h1>Estio support</h1>
<p>Help with setup, your account and the GoHighLevel connection.</p>
<h2>Email</h2>
<p><a href="mailto:support@estio.co">support@estio.co</a></p>
<p>We reply within one working day, Monday to Friday, 9:00–17:00 GMT.</p>
<p>Policies: <a href="/privacy-policy">Privacy policy</a> · <a href="/terms-of-service">Terms of service</a></p>`,
    },
    {
        slug: "marketing",
        title: "What Estio does",
        metaTitle: "What it does",
        metaDescription: "See how Estio brings listings, conversations, AI help and your website together for real estate teams.",
        html: `<h1>What Estio does</h1>
<p>Estio is a CRM for real estate teams. It handles the busywork around listings, clients and your website, and AI helps where it saves time.</p>
<p><a href="/dashboard">Open Estio</a></p>
<h2>Import listings from a link or pasted text</h2>
<p>Paste a listing's web address or its text. Estio reads it with AI, fills in the details and shows you a draft to check. Nothing is saved as final until you review it.</p>
<ul>
<li>Price, size, rooms and features in one draft</li>
<li>You edit the draft before it joins your inventory</li>
<li>Feed listings wait in an inbox until you approve them</li>
</ul>
<h2>Build your website from the same data</h2>
<p>Publish your own property website with pages, a blog, menus and a theme. Show your listings without typing them twice.</p>
<ul>
<li>Choose and order the sections of your home page</li>
<li>Rebuild a page you already have from its web address</li>
<li>Use your own domain</li>
</ul>
<h2>Write in your own voice</h2>
<p>Give Estio a short description of your tone. AI drafts property descriptions and page text in that voice. You decide what to publish.</p>
<ul>
<li>A brand voice you can change for one page</li>
<li>Drafts, not auto-published text</li>
</ul>
<h2>Talk to clients in one inbox</h2>
<p>Keep contacts, conversations and viewings together. Every message sits next to the person and the property it is about.</p>
<ul>
<li>WhatsApp and other channels in one list</li>
<li>Viewings with live translation and notes</li>
<li>Owners, buyers and companies linked to properties</li>
</ul>
<h2>Send SMS from your own phone</h2>
<p>Estio can send and receive SMS through an Android phone and SIM card that you own. <a href="/sim-relay">Read about SIM Relay</a>.</p>`,
    },
    {
        slug: "sim-relay",
        title: "SIM Relay",
        metaTitle: "SIM Relay | Estio",
        metaDescription: "Send and receive CRM SMS through your own Android SIM card instead of paying per-message gateway fees.",
        html: `<h1>SIM Relay</h1>
<p>Use a real Android phone and SIM card as your Estio SMS channel. Send and receive texts from your CRM without per-message gateway fees.</p>
<p><a href="/settings/integrations/sms-relay">Set up SIM Relay</a></p>
<h2>Why teams use it</h2>
<h3>Lower gateway costs</h3>
<p>Your carrier or SIM plan sends the SMS, instead of a gateway that charges for every message.</p>
<h3>A number clients know</h3>
<p>Replies come from the real phone number your clients already recognise.</p>
<h3>Works inside Conversations</h3>
<p>Agents choose Android SMS, send replies and see incoming texts in the same Estio thread.</p>
<h3>Built to avoid lost messages</h3>
<p>An outbox queue, delivery updates and device status help you see what was sent.</p>
<h3>See the real SMS count</h3>
<p>Long messages, emoji and curly quotes can split one text into several billable parts. Estio shows the count before you send.</p>
<h2>When it saves money</h2>
<p>Gateway prices differ by country, carrier and number type. SIM Relay fits teams with steady local SMS volume, where a carrier bundle or unlimited SMS plan costs less than gateway billing. Compare the prices that apply to you.</p>
<p>A text can look like one message to a client but count as several billable parts. In Android SMS mode Estio previews the part count before sending, such as 1 SMS part or 2 SMS parts. Long messages still send as normal, and the full text stays as one message in the conversation.</p>
<h2>How to set it up</h2>
<p><a href="/settings/integrations/sms-relay">Open the settings page</a></p>
<ol>
<li><strong>Sign in to Estio.</strong> Open Estio and choose your Location.</li>
<li><strong>Open SIM Relay settings.</strong> Go to Settings, then Integrations, then SIM Relay.</li>
<li><strong>Download the Android app.</strong> Download the Estio SIM Relay app from that settings page. It is only available after you sign in.</li>
<li><strong>Prepare the phone.</strong> Use a physical Android phone with an active SIM, an SMS allowance, mobile signal and an internet connection.</li>
<li><strong>Pair the phone.</strong> Choose Pair device. Scan the QR code, or type the pairing code in the Android app.</li>
<li><strong>Allow SMS.</strong> Allow the app to send and receive SMS, and keep its foreground service running.</li>
<li><strong>Turn on SIM Relay.</strong> Turn on SIM Relay for the Location once the phone shows as connected.</li>
<li><strong>Send a test.</strong> Open a conversation, choose Android SMS, send a test message and check that the reply appears in Estio.</li>
</ol>
<h2>Safety and compliance</h2>
<ul>
<li><strong>Pairing codes expire.</strong> Each phone is linked with a short-lived QR or manual code.</li>
<li><strong>Device token after pairing.</strong> The Android app gets its device token only after pairing succeeds.</li>
<li><strong>Signed incoming messages.</strong> Incoming SMS webhooks can be checked with the relay secret you set.</li>
<li><strong>Offline-safe queue.</strong> If the phone is offline, messages stay pending. They do not disappear.</li>
</ul>
<p>You stay responsible for consent, opt-out handling, carrier rules and local SMS law. SIM Relay changes the sending path. It does not remove these duties.</p>
<h2>Questions</h2>
<h3>Does SIM Relay replace an SMS gateway?</h3>
<p>For supported SMS workflows in Estio, yes. You send through your own Android SIM instead of a gateway number.</p>
<h3>Can I use an iPhone?</h3>
<p>No. SIM Relay uses the Estio Android app and needs an Android phone.</p>
<h3>Can I use an emulator?</h3>
<p>No. The relay needs a physical phone with a real SIM, because an emulator cannot send carrier SMS.</p>
<h3>What happens if the phone is offline?</h3>
<p>Estio keeps outgoing messages queued or pending, and shows the phone's connection status on the settings page.</p>
<h3>Can I use more than one phone?</h3>
<p>SIM Relay lets you manage paired devices. Check the settings page for what your account supports.</p>
<h3>Is it good for bulk marketing?</h3>
<p>It suits local follow-up and steady agency messaging, not mass sending. Consent, opt-out, carrier rules and local SMS law still apply.</p>
<h3>Why does Estio show SMS parts?</h3>
<p>Carriers often charge per part. Long texts and special characters add parts. Estio shows the estimate before you send, so you can shorten the text when cost matters.</p>`,
    },
];

const HERO_HEADLINE = "The CRM built for real estate teams";
const HERO_SUBHEADLINE = "Contacts, conversations, properties, viewings and your website in one place. AI helps with the busywork and runs on your own computer and subscriptions first.";

/** Home sections use only types the tenant home page renders: generic blocks go through the block renderer. */
const HOME_SECTIONS = [
    {
        id: "intro", type: "text", enabled: true, order: 0,
        htmlContent: `<h1 style="text-align: center">${HERO_HEADLINE}</h1><p style="text-align: center">${HERO_SUBHEADLINE}</p><p style="text-align: center"><a href="/dashboard">Open Estio</a> · <a href="/marketing">See what it does</a></p>`,
    },
    {
        id: "features", type: "features", enabled: true, order: 1, layout: "cards", columns: 3,
        title: "What you can do with Estio",
        items: [
            { icon: "users-round", title: "Contacts and companies", description: "Keep every lead, owner and partner in one place, with notes, tasks and history." },
            { icon: "messages-square", title: "Conversations", description: "Talk to clients on WhatsApp and other channels from one inbox." },
            { icon: "building-2", title: "Properties", description: "Import listings from feeds or a web link, and keep them current." },
            { icon: "languages", title: "Viewings and Live Assist", description: "Plan viewings. Get live translation and help while you talk to a client." },
            { icon: "radar", title: "Prospecting", description: "Find new listings and leads. Review them before they reach your CRM." },
            { icon: "globe", title: "Your website", description: "Publish your own property website from the same data." },
            { icon: "smartphone", title: "SIM Relay", description: `Send and receive SMS through your own Android phone and SIM card. <a href="/sim-relay">Read about SIM Relay</a>.` },
        ],
    },
    {
        id: "about", type: "text", enabled: true, order: 2,
        htmlContent: `<h2>About Estio</h2><p>Estio is a CRM for real estate agencies. Your team works from one place for contacts, messages, listings, viewings and the public website.</p><p>AI is built in. It uses your own computer and the subscriptions you already pay for first. It uses a paid service only when you turn that on.</p>`,
    },
];

const LAYOUT_PATCH = {
    heroContent: { headline: HERO_HEADLINE, subheadline: HERO_SUBHEADLINE },
    homeSections: HOME_SECTIONS,
    navLinks: [
        { label: "Features", href: "/marketing", type: "page" },
        { label: "Support", href: "/support", type: "page" },
        { label: "Sign in", href: "/sign-in", type: "custom" },
    ],
    legalLinks: [
        { label: "Privacy", href: "/privacy-policy" },
        { label: "Terms", href: "/terms-of-service" },
    ],
    publicListingEnabled: false,
    theme: { menuStyle: "top", headerStyle: "solid" },
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const SUBSTO_SLUG = "substo";
const SUBSTO_TITLE = "Substo";
const SUBSTO_SUBTITLE = "Content, video and a living knowledge base for your business.";
const SUBSTO_LAYOUT_PATCH = {
    heroContent: { headline: SUBSTO_TITLE, subheadline: SUBSTO_SUBTITLE },
    homeSections: [{
        id: "intro", type: "text", enabled: true, order: 0,
        htmlContent: `<h1 style="text-align: center">${SUBSTO_TITLE}</h1><p style="text-align: center">${SUBSTO_SUBTITLE}</p>`,
    }],
    navLinks: [
        { label: "Studio", href: "/studio", type: "custom" },
        { label: "Sign in", href: "/sign-in", type: "custom" },
    ],
    publicListingEnabled: false,
    theme: { menuStyle: "top", headerStyle: "solid" },
};

const LEGAL_DRAFT_SLUGS = ["privacy-policy", "terms-of-service"];
const LEGAL_DRAFT_NOTICE = "<p><strong>Draft for review — copied from the Estio policy. Check every section for Substo (content, video and YouTube data) before publishing.</strong></p>";
const toSubsto = (text: string) => text.replace(/estio\.co/gi, "substo.com").replace(/Estio/g, "Substo");

/** Writes unpublished Substo legal drafts copied from the published estio pages. Never overwrites an edited page. */
async function seedSubstoLegalDrafts(substoLocationId: string, summary: string[]) {
    const estio = await db.location.findMany({ where: { isPlatformMaster: true, authRealm: "estio" }, select: { id: true } });
    if (estio.length !== 1) throw new Error(`Expected exactly one estio platform Location, found ${estio.length}.`);
    for (const slug of LEGAL_DRAFT_SLUGS) {
        const source = await db.contentPage.findUnique({ where: { locationId_slug: { locationId: estio[0].id, slug } } });
        if (!source || !source.published) throw new Error(`The estio page /${slug} is not published; nothing to copy.`);
        const html = LEGAL_DRAFT_NOTICE + toSubsto(source.content ?? "");
        const data = {
            title: toSubsto(source.title), content: html, blocks: [{ type: "text", htmlContent: html }], published: false,
            headerStyle: "solid", metaTitle: source.metaTitle ? toSubsto(source.metaTitle) : null,
            metaDescription: source.metaDescription ? toSubsto(source.metaDescription) : null,
        };
        const existing = await db.contentPage.findUnique({ where: { locationId_slug: { locationId: substoLocationId, slug } } });
        if (!existing) {
            if (APPLY) await db.contentPage.create({ data: { locationId: substoLocationId, slug, ...data } });
            summary.push(`page /${slug}: ${APPLY ? "created" : "would create"} (UNPUBLISHED draft)`);
            continue;
        }
        if (existing.updatedAt.getTime() > existing.createdAt.getTime() + EDIT_GRACE_MS) {
            summary.push(`page /${slug}: SKIPPED, edited since it was created (${existing.updatedAt.toISOString()})`);
            continue;
        }
        const unchanged = existing.content === data.content && !existing.published && existing.title === data.title
            && existing.metaTitle === data.metaTitle && existing.metaDescription === data.metaDescription && same(existing.blocks, data.blocks);
        if (unchanged) { summary.push(`page /${slug}: unchanged`); continue; }
        if (APPLY) await db.contentPage.update({ where: { id: existing.id }, data });
        summary.push(`page /${slug}: ${APPLY ? "updated" : "would update"} (seed draft, not edited by a person)`);
    }
}

/** Marks the Substo Location as the substo realm's platform Location and writes a minimal home and navigation. */
async function seedSubsto() {
    console.log(`Mode: ${APPLY ? "APPLY (writes)" : "DRY RUN (no writes)"} (realm substo)`);
    const locations = await db.location.findMany({
        where: { authRealm: "substo", name: SUBSTO_TITLE },
        select: { id: true, name: true, isPlatformMaster: true, websiteSlug: true, websitePublished: true },
    });
    if (locations.length !== 1) throw new Error(`Expected exactly one Location named "${SUBSTO_TITLE}" in authRealm substo, found ${locations.length}.`);
    const location = locations[0];
    console.log(`Target Location: ${location.name} (${location.id})`);
    const summary: string[] = [];

    const holder = await db.location.findFirst({ where: { websiteSlug: SUBSTO_SLUG, NOT: { id: location.id } }, select: { id: true } });
    if (holder) throw new Error(`Another Location (${holder.id}) already uses the address "${SUBSTO_SLUG}".`);
    if (location.websiteSlug && location.websiteSlug !== SUBSTO_SLUG) {
        throw new Error(`The Location already has the website address "${location.websiteSlug}". Change it in the builder first; the seed does not overwrite it.`);
    }
    const otherMaster = await db.location.findFirst({ where: { authRealm: "substo", isPlatformMaster: true, NOT: { id: location.id } }, select: { id: true } });
    if (otherMaster) throw new Error(`Another substo Location (${otherMaster.id}) is already the platform Location.`);
    if (location.isPlatformMaster && location.websiteSlug === SUBSTO_SLUG && location.websitePublished) {
        summary.push("Location: unchanged (platform Location, address substo, published)");
    } else {
        if (APPLY) await db.location.update({ where: { id: location.id }, data: { isPlatformMaster: true, websiteSlug: SUBSTO_SLUG, websitePublished: true } });
        summary.push(`Location: ${APPLY ? "marked" : "would mark"} isPlatformMaster = true, websiteSlug = substo, websitePublished = true (was master ${location.isPlatformMaster}, slug ${location.websiteSlug ?? "NULL"}, published ${location.websitePublished})`);
    }

    const current = await getWebsiteSettings(location.id);
    if (!current) {
        if (APPLY) await saveWebsiteLayout(location.id, SUBSTO_LAYOUT_PATCH, null);
        summary.push(`home + navigation: ${APPLY ? "written" : "would write"} (${SUBSTO_LAYOUT_PATCH.homeSections.length} section, ${SUBSTO_LAYOUT_PATCH.navLinks.length} nav links; no website settings exist yet)`);
    } else if (Object.entries(SUBSTO_LAYOUT_PATCH).every(([key, value]) => same(current.payload[key], value))) {
        summary.push("home + navigation: unchanged");
    } else {
        summary.push(`home + navigation: SKIPPED, website settings already exist and differ (version ${current.version}); edit them in the builder`);
    }
    await seedSubstoLegalDrafts(location.id, summary);

    console.log("\nSummary");
    for (const line of summary) console.log(`- ${line}`);
    if (!APPLY) console.log("\nDry run only. Re-run with --apply to write.");
}

async function main() {
    if (REALM === "substo") return seedSubsto();
    console.log(`Mode: ${APPLY ? "APPLY (writes)" : "DRY RUN (no writes)"}`);
    const locations = await db.location.findMany({
        where: { isPlatformMaster: true, authRealm: "estio" },
        select: { id: true, name: true, domain: true },
    });
    if (locations.length !== 1) throw new Error(`Expected exactly one platform Location (isPlatformMaster, authRealm estio), found ${locations.length}.`);
    const location = locations[0];
    console.log(`Target Location: ${location.name} (${location.id}), domain ${location.domain ?? "NULL (unchanged)"}`);

    const summary: string[] = [];
    for (const page of PAGES) {
        const data = {
            title: page.title, content: page.html, blocks: [{ type: "text", htmlContent: page.html }], published: true,
            headerStyle: "solid", metaTitle: page.metaTitle, metaDescription: page.metaDescription,
        };
        const existing = await db.contentPage.findUnique({ where: { locationId_slug: { locationId: location.id, slug: page.slug } } });
        if (!existing) {
            if (APPLY) await db.contentPage.create({ data: { locationId: location.id, slug: page.slug, ...data } });
            summary.push(`page /${page.slug}: ${APPLY ? "created" : "would create"} (published)`);
            continue;
        }
        if (existing.updatedAt.getTime() > existing.createdAt.getTime() + EDIT_GRACE_MS) {
            summary.push(`page /${page.slug}: SKIPPED, edited since it was created (${existing.updatedAt.toISOString()})`);
            continue;
        }
        const unchanged = existing.content === data.content && existing.published && existing.title === data.title
            && existing.metaTitle === data.metaTitle && existing.metaDescription === data.metaDescription && same(existing.blocks, data.blocks);
        if (unchanged) { summary.push(`page /${page.slug}: unchanged`); continue; }
        if (APPLY) await db.contentPage.update({ where: { id: existing.id }, data });
        summary.push(`page /${page.slug}: ${APPLY ? "updated" : "would update"} (seed copy, not edited by a person)`);
    }

    const current = await getWebsiteSettings(location.id);
    if (!current) {
        if (APPLY) await saveWebsiteLayout(location.id, LAYOUT_PATCH, null);
        summary.push(`home + navigation: ${APPLY ? "written" : "would write"} (${HOME_SECTIONS.length} sections, ${LAYOUT_PATCH.navLinks.length} nav links, ${LAYOUT_PATCH.legalLinks.length} legal links; no website settings exist yet)`);
    } else if (Object.entries(LAYOUT_PATCH).every(([key, value]) => same(current.payload[key], value))) {
        summary.push("home + navigation: unchanged");
    } else {
        summary.push(`home + navigation: SKIPPED, website settings already exist and differ (version ${current.version}); edit them in the builder`);
    }

    console.log("\nSummary");
    for (const line of summary) console.log(`- ${line}`);
    if (!APPLY) console.log("\nDry run only. Re-run with --apply to write.");
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(() => db.$disconnect());
