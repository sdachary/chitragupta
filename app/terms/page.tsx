import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { ThemeToggle } from "@/components/ui/theme-toggle"

export default function TermsPage() {
  return (
    <div className="min-h-dvh bg-background">
      <div className="container mx-auto px-4 sm:px-6 py-4 flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>
        <ThemeToggle />
      </div>

      <main className="container mx-auto px-4 sm:px-6 pb-16 max-w-3xl">
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground mb-2">
          Terms of Service — Chitragupta
        </h1>
        <p className="text-sm text-muted-foreground mb-10">
          Last updated: June 3, 2026
        </p>

        <section className="space-y-8">
          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              1. Acceptance of Terms
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              By accessing or using Chitragupta (&quot;the Service&quot;), you agree to be bound by
              these Terms. If you do not agree, do not use the Service.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              2. Description of Service
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              GST-compliant invoicing and billing platform for Indian businesses.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              3. User Accounts
            </h2>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>You must provide accurate information when creating an account</li>
              <li>You are responsible for maintaining the confidentiality of your credentials</li>
              <li>You must notify us immediately of any unauthorized use</li>
              <li>We reserve the right to suspend or terminate accounts for violation of these terms</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              4. Acceptable Use
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-2">
              You agree not to:
            </p>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Use the Service for any unlawful purpose</li>
              <li>Attempt to bypass rate limits, access controls, or security measures</li>
              <li>Interfere with the operation of the Service</li>
              <li>Use automated means (scrapers, bots) without permission</li>
              <li>Upload malicious code or content</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              5. Payments &amp; Subscriptions
            </h2>
            {/* Razorpay checkout is parked in lib/pricing.ts and
                app/(authenticated)/subscription/page.tsx. Uncomment only with
                that code.
            <p className="text-muted-foreground leading-relaxed">
              Paid subscription tiers. Payments processed via Razorpay. Refund and cancellation
              policies are specified at the point of purchase.
            </p>
            */}
            <p className="text-muted-foreground leading-relaxed">
              Subscriptions are paid by manual transfer, not by an online card payment. We confirm
              a transfer after verifying it with you. Annual access runs to the end of the period
              you paid for and is not refunded in part once it has begun; if something has gone
              wrong, contact us and we will resolve it.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              6. Data &amp; Privacy
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              Your use of the Service is governed by our Privacy Policy, which is incorporated
              by reference.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              7. Intellectual Property
            </h2>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>The Service and its content are owned by Vaya Labs and its licensors</li>
              <li>You retain ownership of any data you submit</li>
              <li>We claim no intellectual property rights over your data</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              8. Limitation of Liability
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              The Service is provided &quot;as is&quot; without warranty of any kind. Vaya Labs shall not be
              liable for any indirect, incidental, or consequential damages arising from your
              use of the Service.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              9. Termination
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              We may terminate or suspend your access at any time, with or without cause, with
              or without notice. Upon termination, your right to use the Service immediately
              ceases.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              10. Changes to Terms
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              We reserve the right to modify these terms at any time. We will notify users of
              material changes via email or in-app notification. Continued use after changes
              constitutes acceptance.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              11. Governing Law
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              These terms shall be governed by the laws of India. Any disputes shall be resolved
              in the courts of [City, State].
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              12. Contact
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              For questions about these terms:{" "}
              <a href="mailto:hello@vayalabs.in" className="text-primary hover:underline">
                hello@vayalabs.in
              </a>
            </p>
          </div>
        </section>
      </main>
    </div>
  )
}
