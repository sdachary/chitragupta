// Copyright 2026 S Deepak Achary
// Licensed under the Apache License, Version 2.0
import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";

const LINKS: { href: string; label: string }[] = [
  { href: "/#features", label: "Features" },
  { href: "/#pricing", label: "Pricing" },
  { href: "/#faq", label: "FAQ" },
  { href: "/guide", label: "User Guide" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/security", label: "Security" },
  { href: "/dpo", label: "DPO" },
];

// Single footer for the whole site. It used to live in app/page.tsx *and* in
// app/layout.tsx, so the landing page rendered the legal links twice.
export function SiteFooter() {
  return (
    <footer className="border-t border-border py-10 bg-background">
      <div className="container mx-auto px-6">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2.5">
              <BrandMark className="h-6 w-6" />
              <span className="font-heading text-sm font-bold tracking-tight">Chitragupta</span>
            </div>
            <a
              href="https://vayalabs.in"
              className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              rel="noopener"
            >
              A Vaya Labs product
            </a>
            <a
              href="mailto:hello@vayalabs.in"
              className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              hello@vayalabs.in
            </a>
            <p className="text-xs text-muted-foreground/70">&copy; 2026 Vaya Labs. All rights reserved.</p>
          </div>
          <nav className="flex flex-wrap items-center gap-x-5 gap-y-2" aria-label="Footer">
            {LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </footer>
  );
}