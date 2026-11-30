// Copyright 2026 S Deepak Achary
// Licensed under the Apache License, Version 2.0
import type { Metadata } from "next";
import { Geist, Geist_Mono, Schibsted_Grotesk } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "next-themes";
import { MotionConfig } from "framer-motion";
import { ServiceWorkerRegister } from "@/components/service-worker";
import { SiteFooter } from "@/components/site-footer";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const schibsted = Schibsted_Grotesk({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700", "800", "900"],
});

export const metadata: Metadata = {
  // Without an explicit base, Next resolves relative og:image / canonical URLs
  // against localhost, so link previews rendered in production pointed at
  // http://localhost:3000. See docs/AUDIT_REPORT.md finding BE-02.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://chitragupta.vayalabs.in"),
  title: {
    default: "Chitragupta — GST Billing & Inventory for Indian Shops",
    template: "%s | Chitragupta",
  },
  description: "GST-compliant billing and inventory for Indian merchants",
  alternates: { canonical: "/" },
  manifest: "/manifest.json",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f6f0" },
    { media: "(prefers-color-scheme: dark)", color: "#17201b" },
  ],
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "Chitragupta — GST Billing & Inventory for Indian Shops",
    description: "GST-compliant billing and inventory for Indian merchants",
    url: "https://chitragupta.vayalabs.in",
    siteName: "Chitragupta",
    type: "website",
    images: [
      {
        url: "/opengraph-image.png",
        width: 1200,
        height: 630,
        alt: "Chitragupta - GST-compliant billing and inventory for Indian merchants",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Chitragupta — GST Billing & Inventory for Indian Shops",
    description: "GST-compliant billing and inventory for Indian merchants",
    images: ["/opengraph-image.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${schibsted.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:px-4 focus:py-2 focus:bg-primary focus:text-primary-foreground focus:rounded-xl focus:text-sm focus:font-bold focus:outline-none"
        >
          Skip to content
        </a>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          {/* Honor the OS "reduce motion" setting for every framer-motion
              transition (DESIGN.md §6). */}
          <MotionConfig reducedMotion="user">{children}</MotionConfig>
        </ThemeProvider>
        <ServiceWorkerRegister />
        <div className="mt-auto">
          <SiteFooter />
        </div>
      </body>
    </html>
  );
}
