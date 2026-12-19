import { appIdentity } from "@/lib/branding/app-identity";
import Provider from '@/app/(main)/provider'
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import AuthWrapper from '@/components/wrapper/auth-wrapper'
import { LiveDeployGuard } from "@/components/deploy/live-deploy-guard"
import { NotificationServiceWorker } from "@/components/notifications/notification-service-worker"
import { GeistSans } from 'geist/font/sans'
import type { Metadata } from 'next'
import '@/app/globals.css'
import '@/components/form/tokens.css'
import '@/components/form/form.css'
import { APP_URL } from '@/lib/app-config';
import { getRuntimeBuildId } from "@/lib/runtime/build-id";
import { headers } from "next/headers";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";

console.log('[MainLayout] Rendering');

const estioMetadata: Metadata = {
  metadataBase: new URL(APP_URL),
  manifest: "/manifest.webmanifest",
  title: {
    default: 'Estio',
    template: `%s | Estio`
  },
  description: 'Estio is a CRM for real estate teams: contacts, conversations, properties, viewings and your website in one place.',
  openGraph: {
    description: 'Estio is a CRM for real estate teams: contacts, conversations, properties, viewings and your website in one place.',
    images: ['https://utfs.io/f/8a428f85-ae83-4ca7-9237-6f8b65411293-eun6ii.png'],
    url: APP_URL
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Estio',
    description: 'Estio is a CRM for real estate teams: contacts, conversations, properties, viewings and your website in one place.',
    siteId: "",
    creator: "@estio_ai",
    creatorId: "",
    images: ['https://utfs.io/f/8a428f85-ae83-4ca7-9237-6f8b65411293-eun6ii.png'],
  },
}

export async function generateMetadata(): Promise<Metadata> {
  const host = (await headers()).get("host") || "";
  if (resolveHostBrand(host, getHostBrandConfig()) === "substo") {
    const identity = appIdentity("substo");
    return {
      title: { default: identity.name, template: `%s | ${identity.name}` },
      description: identity.description,
      icons: { icon: identity.icon, shortcut: identity.icon, apple: identity.icon },
      openGraph: { title: identity.name, description: identity.description },
      twitter: { card: "summary", title: identity.name, description: identity.description },
    };
  }
  return estioMetadata;
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const host = (await headers()).get("host") || "";
  const isSubsto = resolveHostBrand(host, getHostBrandConfig()) === "substo";
  const initialBuildId = await getRuntimeBuildId();

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="theme-color" content={isSubsto ? "#111827" : "#2563eb"} />
        {!isSubsto ? (
          <>
            <link
              rel="preload"
              href="https://utfs.io/f/31dba2ff-6c3b-4927-99cd-b928eaa54d5f-5w20ij.png"
              as="image"
            />
            <link
              rel="preload"
              href="https://utfs.io/f/69a12ab1-4d57-4913-90f9-38c6aca6c373-1txg2.png"
              as="image"
            />
          </>
        ) : null}
      </head>
      <body className={GeistSans.className}>
        <AuthWrapper>
          <Provider>
            <ThemeProvider
              attribute="class"
              defaultTheme="system"
              enableSystem
              disableTransitionOnChange
            >
              {!isSubsto ? <NotificationServiceWorker /> : null}
              <LiveDeployGuard initialBuildId={initialBuildId}>
                {children}
              </LiveDeployGuard>
              <Toaster />
            </ThemeProvider>
          </Provider>
        </AuthWrapper>
      </body>
    </html>
  )
}
