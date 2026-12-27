import Link from "next/link"
import { ArrowLeft, Shield, AlertTriangle } from "lucide-react"
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { Banner } from "@/components/ui/banner"

export default function PrivacyPage() {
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
          Privacy Policy — Chitragupta
        </h1>
        <p className="text-sm text-muted-foreground mb-10">
          Last updated: June 20, 2026
        </p>

        <section className="space-y-8">
          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              1. Data Controller
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              Chitragupta is a product of Vaya Labs (&quot;Vaya Labs&quot;, &quot;we&quot;, &quot;us&quot;). Vaya Labs is the data controller for personal
              data processed through the Service under the Digital Personal Data Protection Act,
              2023 (DPDP Act).
            </p>
            <div className="mt-3 rounded-lg bg-card border border-border p-4 text-sm space-y-1">
              <p><span className="font-medium text-foreground">Data Protection Officer:</span> Deepak Achary</p>
              <p><span className="font-medium text-foreground">Email:</span>{" "}
                <a href="mailto:hello@vayalabs.in" className="text-primary hover:underline">hello@vayalabs.in</a>
              </p>
              <p><span className="font-medium text-foreground">Response SLA:</span> &lt; 72 hours</p>
            </div>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              2. Information We Collect
            </h2>
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-medium text-foreground mb-2">
                  2.1 Information You Provide
                </h3>
                <p className="text-muted-foreground leading-relaxed">
                  Account details (name, email, business name, GSTIN, PAN, address), transaction data
                  (invoices, purchases, payments), customer data, and uploaded documents.
                </p>
              </div>
              <div>
                <h3 className="text-lg font-medium text-foreground mb-2">
                  2.2 Information Collected Automatically
                </h3>
                <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
                  <li>Usage data (pages visited, features used, session duration)</li>
                  <li>Device and browser information</li>
                  <li>IP address and approximate location</li>
                </ul>
              </div>
              <div>
                <h3 className="text-lg font-medium text-foreground mb-2">
                  2.3 Sensitive Personal Data
                </h3>
                <p className="text-muted-foreground leading-relaxed">
                  PAN (Permanent Account Number) is collected for TDS compliance and is encrypted
                  at rest using pgp_sym_encrypt. Decryption occurs only when required for statutory
                  reporting and is logged in our PII audit trail.
                </p>
              </div>
              <div>
                <h3 className="text-lg font-medium text-foreground mb-2">
                  2.4 Payment Information
                </h3>
                {/* Razorpay is parked in lib/pricing.ts, so it is no longer a processor.
                <p className="text-muted-foreground leading-relaxed">
                  We collect billing information necessary to process payments. Payment processing
                  is handled by Razorpay and we do not store full payment card details.
                </p>
                */}
                <p className="text-muted-foreground leading-relaxed">
                  We collect the billing details needed to invoice you and to record your
                  subscription. Payment is made by manual transfer, so we never handle or store
                  card numbers.
                </p>
              </div>
            </div>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              3. How We Use Your Information
            </h2>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>To provide and maintain the Service</li>
              <li>To process transactions and send related communications</li>
              <li>To improve and personalize the Service</li>
              <li>To communicate with you about updates, security, and support</li>
              <li>To detect and prevent fraud or abuse</li>
              <li>To comply with legal and regulatory obligations (GST, TDS, e-invoicing)</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              4. Lawful Basis for Processing (DPDP Act)
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              Under the DPDP Act 2023, we process your personal data on the following bases:
            </p>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li><strong className="text-foreground">Consent:</strong> For features where you have given explicit consent (see Section 9)</li>
              <li><strong className="text-foreground">Contractual Necessity:</strong> For providing the Service you have signed up for</li>
              <li><strong className="text-foreground">Legal Obligation:</strong> For GST, TDS, and e-invoice compliance requirements</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              5. Third-Party Services
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              We use the following third-party services:
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-3 px-4 font-semibold text-foreground">Service</th>
                    <th className="text-left py-3 px-4 font-semibold text-foreground">Purpose</th>
                    <th className="text-left py-3 px-4 font-semibold text-foreground">Data Shared</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  <tr>
                    <td className="py-3 px-4 text-muted-foreground">PostgreSQL (Self-hosted — India)</td>
                    <td className="py-3 px-4 text-muted-foreground">Database</td>
                    <td className="py-3 px-4 text-muted-foreground">All account and transaction data</td>
                  </tr>
                  <tr>
                    <td className="py-3 px-4 text-muted-foreground">Cloudflare Inc.</td>
                    <td className="py-3 px-4 text-muted-foreground">CDN, DNS, DDoS protection</td>
                    <td className="py-3 px-4 text-muted-foreground">IP address, request metadata</td>
                  </tr>
                  {/* Razorpay stops being a subprocessor while checkout is parked in lib/pricing.ts.
                  <tr>
                    <td className="py-3 px-4 text-muted-foreground">Razorpay</td>
                    <td className="py-3 px-4 text-muted-foreground">Payment processing</td>
                    <td className="py-3 px-4 text-muted-foreground">Payment details (PCI-DSS compliant)</td>
                  </tr>
                  */}
                  <tr>
                    <td className="py-3 px-4 text-muted-foreground">Indian NIC (IRP)</td>
                    <td className="py-3 px-4 text-muted-foreground">GST e-invoice generation</td>
                    <td className="py-3 px-4 text-muted-foreground">Invoice data, GSTIN</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-muted-foreground leading-relaxed mt-4 text-sm">
              Each third-party service has its own privacy policy governing the use of your data.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              6. Data Localization &amp; Storage
            </h2>
            <div className="space-y-3">
              <p className="text-muted-foreground leading-relaxed">
                In compliance with DPDP Act Section 16 (data localization requirements) and
                RBI guidelines:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
                <li>All personal data is stored on servers located exclusively in <strong className="text-foreground">India</strong></li>
                <li>Database: Self-hosted PostgreSQL 16 on Oracle Cloud Mumbai (ap-south-1)</li>
                <li>Authentication: Self-hosted GoTrue auth server in India</li>
                <li>Encryption in transit (TLS 1.3) and at rest (AES-256)</li>
                <li>PAN data encrypted at rest using pgp_sym_encrypt</li>
                <li>Access controls, RLS policies, and PII audit logging restrict data access</li>
                <li>Backups are performed daily with 7-day retention, stored in India</li>
              </ul>
            </div>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              7. Data Retention
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              We retain your data for as long as your account is active. After you request
              deletion, your personal data — profile, credentials, sessions, consents,
              grievances and memberships — is erased after the 48-hour cooling-off period.
              Records that law requires a business to keep are kept, but without your name,
              email or phone: invoices, transactions and GST records are retained for 8 years
              (the Income-tax Act s.38 period, which also covers the 72 months the GST Act
              requires) and are then deleted automatically.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              8. Your Rights (DPDP Act 2023)
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-2">
              Under the Digital Personal Data Protection Act, 2023, you have the right to:
            </p>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Access your personal data</li>
              <li>Correct inaccurate data</li>
              <li>Delete your data (right to erasure with 48-hour cooling-off period)</li>
              <li>File a grievance and receive redressal within 90 days</li>
              <li>Withdraw consent at any time</li>
              <li>Be notified of any data breach affecting your personal data</li>
            </ul>
            <div className="mt-3">
              <Link
                href="/dpo"
                className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline font-medium"
              >
                <Shield className="h-4 w-4" />
                View full DPO & Grievance page
              </Link>
            </div>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              9. Consent Management
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              We obtain your explicit consent for specific processing activities. You can manage
              your consent preferences at any time:
            </p>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li><strong className="text-foreground">Profile Storage:</strong> Name, email, business details for account management</li>
              <li><strong className="text-foreground">Invoice Data:</strong> Transaction data for GST compliance</li>
              <li><strong className="text-foreground">Email Updates:</strong> Transactional and service communications</li>
              <li><strong className="text-foreground">Marketing:</strong> Feature announcements and offers (optional)</li>
              <li><strong className="text-foreground">Customer Data:</strong> Processing customer data for billing</li>
            </ul>
            <p className="text-muted-foreground leading-relaxed mt-3">
              To withdraw consent, contact our DPO at{" "}
              <a href="mailto:hello@vayalabs.in" className="text-primary hover:underline">hello@vayalabs.in</a>.
              Processing of withdrawn consent will stop within 24 hours.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" />
              10. Breach Notification
            </h2>
            <Banner className="mb-2 items-start gap-2">
              <div>
                <p className="text-foreground/80 leading-relaxed mb-2">
                  In the event of a data breach affecting your personal data (DPDP Act Section 8(6)):
                </p>
                <ul className="list-disc pl-6 space-y-2 text-foreground/80 leading-relaxed">
                  <li>We will notify the Data Protection Board of India within 72 hours</li>
                  <li>Affected users will be notified via email within 72 hours of confirmation</li>
                  <li>Notification will include nature of breach, affected data, and remediation steps</li>
                </ul>
                <p className="text-foreground/80 leading-relaxed mt-3 text-sm">
                  Report suspected breaches to{" "}
                  <a href="mailto:hello@vayalabs.in" className="text-primary hover:underline">hello@vayalabs.in</a>{" "}
                  with subject &quot;SECURITY INCIDENT — [Your Name]&quot;.
                </p>
              </div>
            </Banner>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              11. Cookies
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              We use essential cookies for authentication and session management. We do not use
              tracking cookies or third-party analytics cookies.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              12. Children&apos;s Privacy
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              The Service is not intended for users under 18. We do not knowingly collect data
              from children.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              13. Changes to This Policy
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              We may update this policy. Material changes will be communicated via email or
              in-app notification. Continued use after changes constitutes acceptance.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              14. Grievance Redressal
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              If you have any concerns about your personal data, please contact our Data Protection Officer:
            </p>
            <div className="mt-3 rounded-lg bg-card border border-border p-4 text-sm space-y-1">
              <p><span className="font-medium text-foreground">DPO:</span> Deepak Achary</p>
              <p><span className="font-medium text-foreground">Email:</span>{" "}
                <a href="mailto:hello@vayalabs.in" className="text-primary hover:underline">hello@vayalabs.in</a>
              </p>
              <p><span className="font-medium text-foreground">Response:</span> Within 72 hours</p>
            </div>
            <p className="text-muted-foreground leading-relaxed mt-3 text-sm">
              If unsatisfied with our response, you may escalate to the{" "}
              <strong className="text-foreground">Data Protection Board of India</strong> at{" "}
              <a href="https://complaints.dpbi.gov.in" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                complaints.dpbi.gov.in
              </a>.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              15. Contact
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              Vaya Labs (Chitragupta)<br />
              Contact:{" "}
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
