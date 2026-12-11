import { ClerkProvider } from "@clerk/nextjs";
import localFont from "next/font/local";
import "@/app/globals.css";

const inter = localFont({
    src: "../fonts/inter-latin-wght-normal.woff2",
    weight: "100 900",
    display: "swap",
});

export const metadata = {
    title: "Securing Connection...",
    description: "SSO Verification",
};

export default function SSOLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <ClerkProvider>
            <html lang="en">
                <body className={inter.className}>
                    <div className="min-h-screen bg-gray-50 flex flex-col justify-center items-center">
                        {children}
                    </div>
                </body>
            </html>
        </ClerkProvider>
    );
}
