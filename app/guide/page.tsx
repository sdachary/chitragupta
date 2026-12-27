import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { ThemeToggle } from "@/components/ui/theme-toggle"

export default function GuidePage() {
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
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground mb-6">
          Chitragupta — User Guide
        </h1>

        <p className="text-muted-foreground leading-relaxed mb-8">
          Chitragupta is a GST-compliant billing and inventory platform for Indian businesses. It helps
          you create tax invoices, track stock, manage purchases, parties and sales, and keep your
          GST records ready for filing. e-Way Bill and e-Invoice generation are available on
          request as part of our Beta. Chitragupta is accessed entirely through your web browser.
        </p>

        <hr className="border-border my-8" />

        <section className="space-y-8">
          <div>
            <h2 className="text-2xl font-semibold text-foreground mb-4">
              Getting Started
            </h2>

            <div className="mb-6">
              <h3 className="text-lg font-medium text-foreground mb-3">
                Accessing the Platform
              </h3>
              <ol className="list-decimal pl-6 space-y-2 text-muted-foreground leading-relaxed">
                <li>
                  Open your web browser and go to the Chitragupta URL provided by your administrator.
                </li>
                <li>
                  Click <strong>Sign Up</strong> and create an account using your email and a password.
                </li>
                <li>
                  Once registered, you can log in anytime from the login page.
                </li>
                <li>
                  After login, you will see the main dashboard with your business overview.
                </li>
              </ol>
            </div>

            <div>
              <h3 className="text-lg font-medium text-foreground mb-3">
                Browser Requirements
              </h3>
              <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
                <li>
                  Any modern browser (Chrome, Firefox, Edge, Safari) — latest version recommended.
                </li>
                <li>Internet connection required (the app runs online).</li>
              </ul>
            </div>
          </div>
        </section>

        <hr className="border-border my-8" />

        <section className="space-y-6">
          <h2 className="text-2xl font-semibold text-foreground mb-4">
            Key Features
          </h2>

          <ul className="list-disc pl-6 space-y-3 text-muted-foreground leading-relaxed">
            <li>
              <strong>GST-Compliant Invoicing</strong> — Create sales invoices with automatic GST
              calculation (CGST, SGST, IGST), HSN/SAC codes, and sequential invoice numbering.
            </li>
            <li>
              <strong>Inventory / Stock Management</strong> — Track stock levels, add/update stock
              items, and get low-stock alerts.
            </li>
            <li>
              <strong>Purchase Management</strong> — Record purchases with TDS calculation (sections
              194C, 194H, 194I, 194J) and supplier GSTIN tracking.
            </li>
            <li>
              <strong>E-Way Bill &amp; E-Invoice (Beta)</strong> — Generate and cancel e-way bills
              and request an IRN for an invoice. Available on request while we finish validating
              the live GST round trip; email hello@vayalabs.in to switch it on for your account.
            </li>
            <li>
              <strong>Customer &amp; Party Management</strong> — Maintain a party ledger with contact
              details, GSTIN, and transaction history.
            </li>
            <li>
              <strong>Reports &amp; Dashboard</strong> — View daily sales summaries, monthly GST
              summaries, TDS records, and purchase reports. Export reports as Excel or CSV.
            </li>
            <li>
              <strong>Data Backup &amp; Export</strong> — Download full merchant data backup or
              export per-table reports in Excel, CSV, or JSON format.
            </li>
            <li>
              <strong>Dark Mode</strong> — Toggle between light and dark themes from the header.
            </li>
            <li>
              <strong>Subscription Management</strong> — Manage your plan and billing through the
              subscription page.
            </li>
          </ul>
        </section>

        <hr className="border-border my-8" />

        <section className="space-y-8">
          <h2 className="text-2xl font-semibold text-foreground mb-4">
            Common Tasks
          </h2>

          <div>
            <h3 className="text-lg font-medium text-foreground mb-3">
              1. Create a Sales Invoice
            </h3>
            <ol className="list-decimal pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Log in and click <strong>Billing</strong> or <strong>New Transaction</strong> from the navigation.</li>
              <li>Select the customer/party from the list (or add a new one).</li>
              <li>Add items with HSN codes, quantity, rate, and GST rate.</li>
              <li>The system auto-calculates the tax split (CGST/SGST/IGST).</li>
              <li>Review the invoice and click <strong>Save</strong>. The invoice number is generated automatically.</li>
              <li>After saving, you can print the invoice or download it.</li>
            </ol>
          </div>

          <div>
            <h3 className="text-lg font-medium text-foreground mb-3">
              2. Record a Purchase
            </h3>
            <ol className="list-decimal pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Go to <strong>Purchases</strong> from the navigation menu.</li>
              <li>Click <strong>New Purchase</strong>.</li>
              <li>Select the supplier and enter their GSTIN, PAN (if applicable).</li>
              <li>Add items with HSN codes, quantity, and rate. Set the GST rate for each item.</li>
              <li>If TDS applies, choose the TDS section (194C, 194H, etc.) and check <strong>Deduct TDS</strong>.</li>
              <li>Click <strong>Save</strong> to record the purchase.</li>
            </ol>
          </div>

          <div>
            <h3 className="text-lg font-medium text-foreground mb-3">
              3. Generate an E-Way Bill
            </h3>
            <ol className="list-decimal pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Go to <strong>Reports</strong> and find the invoice in the sales table.</li>
              <li>Click the <strong>truck icon</strong> in that row to open the e-way bill dialog.</li>
              <li>Enter transport details (vehicle number is required, plus transporter name, vehicle type and distance).</li>
              <li>Click <strong>Generate</strong>. The e-way bill number (EWBN) will appear on the invoice.</li>
              <li>You can cancel an e-way bill from the same screen.</li>
            </ol>
            <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
              The truck icon only appears on GST Bill invoices that do not already have an e-way
              bill, so the button disappears once one exists.
            </p>
            <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
              This is a Beta feature and is not connected on every deployment. If it is not
              switched on for your account the attempt is refused and your invoice is untouched —
              nothing is sent to the GST portal. Email hello@vayalabs.in to enable it.
            </p>
          </div>

          <div>
            <h3 className="text-lg font-medium text-foreground mb-3">
              4. Check Stock &amp; Inventory
            </h3>
            <ol className="list-decimal pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Go to <strong>Stock</strong> from the sidebar navigation.</li>
              <li>View all stock items in a table. On mobile, items are shown as cards.</li>
              <li>Use the search bar to find a specific item.</li>
              <li>Click on any item to view details or use the edit button to update quantity/price.</li>
              <li>Low-stock items are highlighted with a notification badge on the header.</li>
            </ol>
          </div>

          <div>
            <h3 className="text-lg font-medium text-foreground mb-3">
              5. Export Data or Backup
            </h3>
            <ol className="list-decimal pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Go to <strong>Settings</strong> → <strong>Backup &amp; Export</strong>.</li>
              <li>To download a full backup, click <strong>Download Full Backup</strong> (JSON format).</li>
              <li>To export specific data, choose the table (e.g., Sales, Purchases, Stock) and pick Excel, CSV, or JSON format.</li>
              <li>You can also export reports from the <strong>Reports</strong> page using the Excel button in each tab.</li>
            </ol>
          </div>
        </section>

        <hr className="border-border my-8" />

        <section className="space-y-6">
          <h2 className="text-2xl font-semibold text-foreground mb-4">
            Subscription Plans
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-3 px-4 font-semibold text-foreground">Plan</th>
                  <th className="text-left py-3 px-4 font-semibold text-foreground">Monthly</th>
                  <th className="text-left py-3 px-4 font-semibold text-foreground">Annual</th>
                  <th className="text-left py-3 px-4 font-semibold text-foreground">Features</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <tr>
                  <td className="py-3 px-4 text-muted-foreground"><strong>Trial (14 days)</strong></td>
                  <td className="py-3 px-4 text-muted-foreground">₹0</td>
                  <td className="py-3 px-4 text-muted-foreground">—</td>
                  <td className="py-3 px-4 text-muted-foreground">25 records/day, 2 members</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 text-muted-foreground"><strong>Paid</strong></td>
                  <td className="py-3 px-4 text-muted-foreground">₹999</td>
                  <td className="py-3 px-4 text-muted-foreground">₹9,999</td>
                  <td className="py-3 px-4 text-muted-foreground">Unlimited records and members, TDS, Priority Support</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground leading-relaxed">
            The annual plan is <strong>₹9,999 for twelve months — ten paid, two free</strong>. Both prices include GST.
            Check your current plan under <strong>Settings</strong> → <strong>Subscription &amp; Plan</strong>.
          </p>
        </section>

        <hr className="border-border my-8" />

        <section className="space-y-6">
          <h2 className="text-2xl font-semibold text-foreground mb-4">
            Troubleshooting
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-3 px-4 font-semibold text-foreground">Issue</th>
                  <th className="text-left py-3 px-4 font-semibold text-foreground">Likely Cause</th>
                  <th className="text-left py-3 px-4 font-semibold text-foreground">Solution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <tr>
                  <td className="py-3 px-4 text-muted-foreground">Cannot log in</td>
                  <td className="py-3 px-4 text-muted-foreground">Wrong email/password</td>
                  <td className="py-3 px-4 text-muted-foreground">Use the <strong>Forgot Password</strong> link to reset.</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 text-muted-foreground">Invoice not saving</td>
                  <td className="py-3 px-4 text-muted-foreground">Missing required fields</td>
                  <td className="py-3 px-4 text-muted-foreground">Ensure customer, items, and GST details are filled.</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 text-muted-foreground">E-Way bill generation fails</td>
                  <td className="py-3 px-4 text-muted-foreground">Beta not enabled, or missing transport fields</td>
                  <td className="py-3 px-4 text-muted-foreground">Add a vehicle number first. If the message says the feature is not connected, email hello@vayalabs.in to enable it.</td>
                </tr>
                {/* Checkout is parked, so the page cannot fail for want of Razorpay keys.
                <tr>
                  <td className="py-3 px-4 text-muted-foreground">Payment page not loading</td>
                  <td className="py-3 px-4 text-muted-foreground">Razorpay keys not configured</td>
                  <td className="py-3 px-4 text-muted-foreground">Contact your administrator to set up payment keys.</td>
                </tr>
                */}
                <tr>
                  <td className="py-3 px-4 text-muted-foreground">Stock not updating</td>
                  <td className="py-3 px-4 text-muted-foreground">Session may have expired</td>
                  <td className="py-3 px-4 text-muted-foreground">Log out and log back in. Check internet connection.</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 text-muted-foreground">Dark mode not persisting</td>
                  <td className="py-3 px-4 text-muted-foreground">Browser cache issue</td>
                  <td className="py-3 px-4 text-muted-foreground">Clear browser cache or toggle theme again.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <hr className="border-border my-8" />

        <section>
          <h2 className="text-2xl font-semibold text-foreground mb-4">
            Support
          </h2>
          <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
            <li>
              For account issues or feature requests, contact your system administrator.
            </li>
            <li>
              Report technical issues via the <strong>Help</strong> or <strong>Support</strong> option in the app
              (if available).
            </li>
            <li>
              For urgent issues, reach out to the development team through the project&apos;s
              support channel.
            </li>
          </ul>
        </section>
      </main>
    </div>
  )
}
