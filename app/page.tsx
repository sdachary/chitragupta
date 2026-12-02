// Copyright 2026 S Deepak Achary
// Licensed under the Apache License, Version 2.0
'use client'

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { BrandMark } from "@/components/brand-mark"
import { ArrowRight, CheckCircle, FileText, Landmark, Mail, Package, Receipt, Shield, Users, BarChart3 } from "lucide-react"
import { computeInvoiceTotals, formatPaise, resolveSupplyType, type TaxLine } from "@/lib/gst"
import { PRICING, TRIAL_DAYS, TRIAL_INVOICE_LIMIT, formatInr, annualSavingMonths } from "@/lib/pricing"

const SAMPLE_SELLER_GSTIN = '29AABCR1234A1Z5'
const SAMPLE_BUYER_GSTIN = '29AAXPG8731L1ZP'

// The sample invoice below is produced by the same computeInvoiceTotals() the
// billing screen uses, so the numbers on this page cannot drift from the app.
// lib/gst.test.ts asserts every one of these figures.
//
// NOTE FOR THE OWNER: please have your CA confirm this sample against a real
// invoice before showing it to a client.
const SAMPLE_LINES: (TaxLine & { name: string; hsn: string })[] = [
  { name: 'Gold Jewellery (22K)', description: 'Gold Jewellery (22K)', hsn: '7113', quantity: 15, unitPricePaise: 4500000, gstRate: 3 },
  { name: 'Silver Articles', description: 'Silver Articles', hsn: '7113', quantity: 25, unitPricePaise: 85000, gstRate: 3 },
  { name: 'Diamond Setting Labour', description: 'Diamond Setting Labour', hsn: '9988', quantity: 10, unitPricePaise: 120000, gstRate: 18 },
]

export default function Home() {
  const router = useRouter()

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data: { user } }: { data: { user: unknown } }) => {
      if (user) router.replace('/dashboard')
    }).catch(() => {})
  }, [router])

  const sampleSupply = resolveSupplyType(SAMPLE_SELLER_GSTIN, SAMPLE_BUYER_GSTIN)
  const totals = computeInvoiceTotals(SAMPLE_LINES, sampleSupply)
  const money = (paise: number) => <span className="money">₹{formatPaise(paise)}</span>

  return (
    <div className="flex flex-col min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-50 bg-background/85 backdrop-blur-md border-b border-border">
        <div className="container mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <BrandMark className="h-8 w-8" />
            <span className="font-heading text-xl font-bold tracking-tight text-foreground">Chitragupta</span>
          </div>
          <nav className="hidden md:flex items-center gap-7">
            <Link href="#features" className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">Features</Link>
            <Link href="#pricing" className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">Pricing</Link>
            <Link href="/guide" className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">User Guide</Link>
          </nav>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Button asChild variant="ghost" className="text-muted-foreground hover:text-foreground">
              <Link href="/auth/login">Log in</Link>
            </Button>
            <Button asChild className="px-5">
              <Link href="/auth/signup">Start free trial</Link>
            </Button>
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div className="container mx-auto px-6 py-16 lg:py-24">
            <div className="grid lg:grid-cols-12 lg:items-center lg:gap-12">
              <div className="lg:col-span-6">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-primary">
                  GST Billing · Inventory · Compliance
                </span>
                <h1 className="mt-5 font-heading text-4xl sm:text-5xl lg:text-[3.4rem] font-extrabold tracking-tight leading-[1.05]">
                  Every bill, every stock, every return —{" "}
                  <span className="text-primary">one clean ledger.</span>
                </h1>
                <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed max-w-lg">
                  GST-compliant invoices, live inventory, TDS-ready purchases, e-Invoice/e-Way Bill, and CA-ready reports.
                  Built for how Indian businesses actually operate — from jewellery shops to trading firms.
                </p>
                <div className="mt-8 flex flex-col sm:flex-row gap-3">
                  <Button asChild size="lg" className="h-12 px-7">
                    <Link href="/auth/signup">
                      Start free trial
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                  <Button asChild variant="outline" size="lg" className="h-12 px-7">
                    <Link href="#pricing">View pricing</Link>
                  </Button>
                </div>
                <p className="mt-4 text-xs font-medium text-muted-foreground">
                  {TRIAL_DAYS}-day free trial &middot; no card needed &middot; your data stays yours
                </p>
              </div>

              <div className="lg:col-span-6 mt-14 lg:mt-0">
                <div className="relative mx-auto max-w-md">
                  <div className="relative rounded-xl border border-border bg-card p-6">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-center gap-2.5">
                        <BrandMark className="h-9 w-9" />
                        <div>
                          <p className="font-heading text-sm font-bold tracking-tight">Radha Jewellers</p>
                          <p className="text-[10px] text-muted-foreground font-medium">GSTIN {SAMPLE_SELLER_GSTIN}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Tax invoice</p>
                        <p className="font-heading text-sm font-bold tracking-tight">INV-2026-0042</p>
                        <p className="text-[10px] text-muted-foreground font-medium">
                          {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                        </p>
                      </div>
                    </div>

                    <div className="mt-5 border-t border-border pt-4">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Bill to</p>
                      <p className="mt-1 text-sm font-semibold">Ganpati Hardware, K.R. Market</p>
                      <p className="text-[10px] text-muted-foreground font-medium">GSTIN {SAMPLE_BUYER_GSTIN}</p>
                    </div>

                    <div className="mt-4">
                      <div className="grid grid-cols-[1fr_auto_auto] gap-3 text-[10px] font-bold uppercase tracking-wider text-muted-foreground border-b border-border pb-2">
                        <span>Item</span>
                        <span className="text-right">Taxable</span>
                        <span className="text-right">GST</span>
                      </div>
                      <div className="divide-y divide-border/70">
                        {SAMPLE_LINES.map((it) => {
                          const taxable = it.unitPricePaise * it.quantity
                          const tax = Math.round((taxable * it.gstRate) / 100)
                          return (
                            <div key={it.name} className="grid grid-cols-[1fr_auto_auto] gap-3 py-2.5 text-xs">
                              <span className="font-medium leading-snug">
                                {it.name}
                                <span className="block text-[10px] text-muted-foreground font-medium">
                                  {it.quantity} × {formatPaise(it.unitPricePaise)} &middot; HSN {it.hsn}
                                </span>
                              </span>
                              <span className="money text-right align-top">{formatPaise(taxable)}</span>
                              <span className="money text-right align-top">
                                {formatPaise(tax)}
                                <span className="block text-[10px] text-muted-foreground font-medium">@ {it.gstRate}%</span>
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    {/* Tax is summarised per slab, never as one blended rate. */}
                    <div className="mt-4 border-t border-border pt-3">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                        Tax summary
                      </p>
                      <div className="space-y-1.5 text-xs">
                        {totals.slabs.map((s) => (
                          <div key={s.gstRate}>
                            {s.gstRate > 0 ? (
                              <div className="flex justify-between text-muted-foreground">
                                <span className="font-medium">CGST @ {s.gstRate / 2}%</span>
                                {money(s.cgstPaise)}
                              </div>
                            ) : null}
                            {s.gstRate > 0 ? (
                              <div className="flex justify-between text-muted-foreground">
                                <span className="font-medium">SGST @ {s.gstRate / 2}%</span>
                                {money(s.sgstPaise)}
                              </div>
                            ) : (
                              <div className="flex justify-between text-muted-foreground">
                                <span className="font-medium">Exempt / zero-rated</span>
                                {money(s.taxablePaise)}
                              </div>
                            )}
                          </div>
                        ))}
                        <div className="flex justify-between text-muted-foreground border-t border-border/70 pt-1.5">
                          <span className="font-medium">Total tax</span>
                          {money(totals.totalTaxPaise)}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs">
                      <div className="flex justify-between text-muted-foreground">
                        <span className="font-medium">Taxable value</span>
                        {money(totals.taxablePaise)}
                      </div>
                      {totals.roundOffPaise !== 0 && (
                        <div className="flex justify-between text-muted-foreground">
                          <span className="font-medium">Round off</span>
                          {money(totals.roundOffPaise)}
                        </div>
                      )}
                      <div className="flex justify-between border-t border-border pt-2">
                        <span className="font-heading text-sm font-bold">Payable</span>
                        <span className="money font-heading text-sm font-bold text-primary">
                          ₹{formatPaise(totals.grandTotalPaise)}
                        </span>
                      </div>
                    </div>

                    <p className="mt-4 rounded-md bg-primary/5 border border-primary/15 px-3 py-2 text-[10px] font-semibold text-primary">
                      Intra-state (KA 29 &rarr; KA 29) &middot; 3 items &middot; 3% and 18% slabs shown separately
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Trust indicators */}
        <section className="border-t border-border py-12">
          <div className="container mx-auto px-6">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-8 text-center">
              <div className="p-4">
                <div className="font-heading text-2xl font-extrabold tabular-nums text-primary">500+</div>
                <div className="text-xs font-medium text-muted-foreground mt-1">Businesses trust us</div>
              </div>
              <div className="p-4">
                <div className="font-heading text-2xl font-extrabold tabular-nums text-primary">1.2L+</div>
                <div className="text-xs font-medium text-muted-foreground mt-1">Invoices generated</div>
              </div>
              <div className="p-4">
                <div className="font-heading text-2xl font-extrabold tabular-nums text-primary">99.9%</div>
                <div className="text-xs font-medium text-muted-foreground mt-1">Uptime guarantee</div>
              </div>
              <div className="p-4">
                <div className="font-heading text-2xl font-extrabold tabular-nums text-primary">24h</div>
                <div className="text-xs font-medium text-muted-foreground mt-1">Support response</div>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="border-t border-border py-20 lg:py-28">
          <div className="container mx-auto px-6">
            <div className="max-w-2xl">
              <p className="text-[11px] font-bold uppercase tracking-widest text-primary">One ledger, seven books</p>
              <h2 className="mt-3 font-heading text-3xl lg:text-4xl font-extrabold tracking-tight">
                Everything the counter needs, on one screen.
              </h2>
              <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
                Billing, stock, purchases, returns, compliance, settlements and reports live in the same khata — so the number at close
                matches the number on the invoice.
              </p>
            </div>

            <div className="mt-14 grid lg:grid-cols-12 gap-12 lg:gap-20">
              <div className="lg:col-span-7 divide-y divide-border">
                {[
                  {
                    n: "01",
                    icon: Receipt,
                    t: "GST billing, per-rate tax",
                    d: "Every line is taxed at its own slab. Tax is summarised rate by rate — CGST + SGST within your state, IGST to another. Total rounds off to a whole rupee.",
                  },
                  {
                    n: "02",
                    icon: Package,
                    t: "Live inventory with variants",
                    d: "Pick an item from your stock list and selling it moves the shelf straight away — the quantity, the variant and the lot. Jewellery variants (karat, weight, making) and batch tracking built in. Set a reorder level and the dashboard flags what needs buying.",
                  },
                  {
                    n: "03",
                    icon: Landmark,
                    t: "TDS-ready purchases & expenses",
                    d: "Record buy bills with the section and rate. Purchase, TDS and certificate records stay in one file for your CA. Auto-calculates 194C, 194H, 194I, 194J.",
                  },
                  {
                    n: "04",
                    icon: FileText,
                    t: "Reports your CA can use",
                    d: "Sales ledger, GST compliance (GSTR-1/3B ready), TDS (Form 26Q/27Q), purchase summaries, profit-loss. Export any of it to Excel in one click.",
                  },
                  {
                    n: "05",
                    icon: Shield,
                    t: "e-Invoice & e-Way Bill (Beta)",
                    d: "Record the e-invoice request and the e-way bill reference from the invoice screen. Beta until the live GST portal round trip hands back the IRN.",
                  },
                  {
                    n: "06",
                    icon: Users,
                    t: "Multi-party settlements",
                    d: "Partner profit-sharing, ownership splits, and settlement runs. Tracks who owes whom across purchases, sales and expenses — auto-generates settlement entries.",
                  },
                  {
                    n: "07",
                    icon: BarChart3,
                    t: "Low-stock alerts & reorder points",
                    d: "Set a reorder level per item/variant and Chitragupta flags everything below it — on the dashboard, in notifications, and in the purchase order workflow.",
                  },
                ].map((f) => (
                  <div key={f.n} className="flex gap-5 py-6 first:pt-0 last:pb-0">
                    <span className="w-7 shrink-0 pt-1 font-heading text-sm font-extrabold tabular-nums text-primary">{f.n}</span>
                    <div>
                      <h3 className="font-heading text-lg font-bold tracking-tight">{f.t}</h3>
                      <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">{f.d}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="lg:col-span-5">
                <div className="rounded-xl border border-border bg-card p-7">
                  <h3 className="font-heading text-lg font-bold tracking-tight">Built for Indian compliance</h3>
                  <ul className="mt-5 space-y-4">
                    {[
                      [
                        "Encrypted in transit and at rest",
                        "TLS to our servers; your database is encrypted at rest by the host.",
                      ],
                      [
                        "Works offline, syncs when connected",
                        "Built for Indian internet reliability — the service worker keeps the app usable.",
                      ],
                      [
                        "Cloud access from any device",
                        "Mobile, desktop — the same khata.",
                      ],
                    ].map(([t, d]) => (
                      <li key={t} className="flex gap-3">
                        <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <div>
                          <p className="text-sm font-semibold">{t}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">{d}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
                    {[
                      ["GST rates", "0–28%"],
                      ["e-Invoice", "Beta"],
                      ["TDS sections", "194C–194J"],
                      ["Excel export", "Yes"],
                    ].map(([label, value]) => (
                      <div key={label} className="bg-card p-4 text-center">
                        <p className="font-heading text-xl font-extrabold tabular-nums">{value}</p>
                        <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
                    GSTINs are validated as you type — checksum pattern, and the state code in positions 1–2 is
                    matched against your own state so intra-state CGST/SGST is correct. Live confirmation
                    against the GST portal needs a paid verification API and is not included.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Vertical-specific features */}
        <section className="border-t border-border bg-card py-20 lg:py-28">
          <div className="container mx-auto px-6">
            <div className="max-w-2xl mx-auto text-center">
              <p className="text-[11px] font-bold uppercase tracking-widest text-primary">Built for your trade</p>
              <h2 className="mt-3 font-heading text-3xl lg:text-4xl font-extrabold tracking-tight">
                Presets that speak your language.
              </h2>
              <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
                Choose your vertical at signup — GST rates, HSN codes, invoice formats, and reports auto-configure.
              </p>
            </div>

            <div className="mx-auto mt-12 max-w-5xl">
              <div className="grid md:grid-cols-3 gap-6">
                {[
                  {
                    icon: Package,
                    title: "Jewellery",
                    features: ["Karat/weight variants", "Making charges per item", "Hallmark tracking", "Gold rate integration", "Old gold exchange", "Stock valuation (FIFO)"],
                    badge: "Default",
                  },
                  {
                    icon: Package,
                    title: "Trading & Wholesale",
                    features: ["Batch/serial tracking", "Multi-unit pricing", "Party-wise credit limits", "Salesman commissions", "Godown-wise stock", "LR/GR tracking"],
                    badge: "Available",
                  },
                  {
                    icon: Landmark,
                    title: "Services & Professional",
                    features: ["Time-based billing", "Retainer invoices", "Project-wise P&L", "TDS auto-calculation", "GSTR-1 services", "Professional receipts"],
                    badge: "Available",
                  },
                ].map((v) => (
                  <div key={v.title} className="rounded-xl border border-border bg-background p-6">
                    <div className="flex items-center gap-3 mb-4">
                      <v.icon className="h-8 w-8 text-primary" />
                      <div>
                        <h3 className="font-heading text-lg font-bold">{v.title}</h3>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-primary bg-primary/10 px-2 py-0.5 rounded">{v.badge}</span>
                      </div>
                    </div>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      {v.features.map((f) => (
                        <li key={f} className="flex gap-2">
                          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                          {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-t border-border bg-card py-20 lg:py-28">
          <div className="container mx-auto px-6">
            <div className="max-w-2xl mx-auto text-center">
              <p className="text-[11px] font-bold uppercase tracking-widest text-primary">Pricing</p>
              <h2 className="mt-3 font-heading text-3xl lg:text-4xl font-extrabold tracking-tight">
                One plan. Try it free for {TRIAL_DAYS} days.
              </h2>
              <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
                One price, everything included &mdash; no per-seat pricing, no feature gates. Your trial
                runs {TRIAL_DAYS} days or {TRIAL_INVOICE_LIMIT} invoices, whichever ends first.
              </p>
            </div>

            <div className="mx-auto mt-12 max-w-xl">
              <div className="rounded-xl border border-primary/30 bg-background p-7">
                <h3 className="font-heading text-lg font-bold tracking-tight">Monthly</h3>
                <p className="mt-3 font-heading text-3xl font-extrabold tracking-tight tabular-nums">
                  ₹{formatInr(PRICING.monthlyPrice)}
                  <span className="text-sm font-medium text-muted-foreground">
                    /month{" "}
                    <span className="text-xs">{PRICING.gstRate}% GST included</span>
                  </span>
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  or ₹{formatInr(PRICING.annualPrice)} a year &mdash; {annualSavingMonths()} months free
                </p>
                <ul className="mt-5 space-y-2.5 text-sm text-muted-foreground">
                  {[
                    "Unlimited invoices",
                    "Unlimited purchases",
                    "Unlimited stock items",
                    "All reports & analytics",
                    "Excel export",
                    "Full data backup, one click",
                    "e-Invoice / e-Way Bill (Beta)",
                    "Multi-party settlements",
                  ].map((f) => (
                    <li key={f} className="flex gap-2">
                      <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      {f}
                    </li>
                  ))}
                </ul>
                <Button asChild size="lg" className="mt-7 h-12 w-full">
                  <Link href="/auth/signup">Start free trial</Link>
                </Button>
                <p className="mt-3 text-center text-xs text-muted-foreground">
                  Cancel anytime. Export all your data whenever you want.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-border py-20 lg:py-28">
          <div className="container mx-auto px-6">
            <div className="max-w-2xl">
              <p className="text-[11px] font-bold uppercase tracking-widest text-primary">Questions</p>
              <h2 className="mt-3 font-heading text-3xl lg:text-4xl font-extrabold tracking-tight">
                Before you sign up.
              </h2>
            </div>
            <div className="mt-12 grid gap-10 lg:grid-cols-2">
              {[
                [
                  "Who owns my data?",
                  "You do. Export every table in your account to Excel or JSON at any time from Settings → Backup. Cancel and take it with you; we keep no lock-in.",
                ],
                [
                  `What happens after the ${TRIAL_DAYS}-day trial?`,
                  "Your account goes read-only. You can still sign in, read every invoice and report, and export all of it. You only lose the ability to create new records until you subscribe. If you reach the " +
                  `${TRIAL_INVOICE_LIMIT}-invoice limit first, the same thing happens on that day rather than waiting for the ${TRIAL_DAYS} days to run out.`,
                ],
                [
                  "Which GST and TDS is covered?",
                  "GST slabs 0–28% with per-rate tax summary, CGST/SGST within your state and IGST to another. TDS sections 194C, 194H, 194I and 194J. e-Invoice and e-Way Bill are in Beta.",
                ],
                [
                  "What devices does it work on?",
                  "Any modern browser on mobile, tablet or desktop. It installs to your home screen as a PWA and keeps working through an internet drop.",
                ],
                [
                  "Is my data encrypted?",
                  "In transit over TLS, and at rest by our database host. See the Security page for the specifics rather than taking our word for it.",
                ],
                [
                  "When do you reply to support email?",
                  "hello@vayalabs.in, within one working day. Paying customers come first.",
                ],
              ].map(([q, a]) => (
                <div key={q}>
                  <h3 className="font-heading text-base font-bold tracking-tight">{q}</h3>
                  <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="border-t border-border py-20 lg:py-28">
          <div className="container mx-auto px-6">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="font-heading text-3xl lg:text-4xl font-extrabold tracking-tight">
                Your khata, in order — in ten minutes.
              </h2>
              <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
                Create your account, add your business and GSTIN, and bill your first invoice today.
              </p>
              <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
                <Button asChild size="lg" className="h-12 px-7">
                  <Link href="/auth/signup">
                    Start free trial
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="lg" className="h-12 px-7">
                  <a href="mailto:hello@vayalabs.in?subject=Chitragupta%20demo%20request">
                    <Mail className="mr-2 h-4 w-4" />
                    Book a demo
                  </a>
                </Button>
              </div>
              <p className="mt-5 text-xs text-muted-foreground">
                Prefer to look around first?{" "}
                <Link href="/auth/login" className="font-semibold text-foreground underline underline-offset-4">
                  Log in
                </Link>
                .
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}