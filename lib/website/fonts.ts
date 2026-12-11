import localFont from "next/font/local";

// Self-hosted (OFL) variable fonts: the build needs no network access for fonts.
const heading = localFont({
  src: "../../app/fonts/montserrat-latin-wght-normal.woff2",
  variable: "--font-heading",
  weight: "100 900",
  display: "swap",
});
const body = localFont({
  src: "../../app/fonts/inter-latin-wght-normal.woff2",
  variable: "--font-sans",
  weight: "100 900",
  display: "swap",
});
export const websiteBodyClassName = `${body.variable} ${heading.variable} font-sans min-h-screen flex flex-col`;
