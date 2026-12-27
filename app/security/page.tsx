import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { ThemeToggle } from "@/components/ui/theme-toggle"

export default function SecurityPage() {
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
          Security Policy — Chitragupta
        </h1>
        <p className="text-sm text-muted-foreground mb-10">
          Last updated: June 3, 2026
        </p>

        <section className="space-y-8">
          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              Supported Versions
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              Only the latest deployed version of Chitragupta receives security updates.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              Reporting a Vulnerability
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              We take security seriously. If you discover a security vulnerability, please report it privately:
            </p>
            <p className="text-muted-foreground leading-relaxed mb-4">
              <strong>Email:</strong>{" "}
              <a href="mailto:hello@vayalabs.in" className="text-primary hover:underline">
                hello@vayalabs.in
              </a>
            </p>
            <p className="text-muted-foreground leading-relaxed mb-4">
              <strong>Do not</strong> file a public GitHub issue or discuss the vulnerability in public forums.
            </p>

            <h3 className="text-lg font-medium text-foreground mb-2 mt-6">
              What to include:
            </h3>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>Description of the vulnerability</li>
              <li>Steps to reproduce</li>
              <li>Affected versions</li>
              <li>Any potential impact</li>
            </ul>

            <h3 className="text-lg font-medium text-foreground mb-2 mt-6">
              Response timeline:
            </h3>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li><strong>24 hours:</strong> Acknowledgment of receipt</li>
              <li><strong>7 days:</strong> Initial assessment and remediation plan</li>
              <li><strong>30 days:</strong> Fix deployed (or rationale for extended timeline)</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              Security Practices
            </h2>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>All traffic encrypted with TLS 1.3</li>
              <li>Authentication via Supabase with PKCE flow</li>
              <li>Row-Level Security (RLS) enforces data isolation</li>
              <li>Rate limiting on auth and API endpoints</li>
              <li>Regular dependency updates</li>
              <li>Content Security Policy headers enforced</li>
              <li>No hardcoded secrets in client-side code</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground mb-3">
              Bug Bounty
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              We do not currently offer a bug bounty program.
            </p>
          </div>
        </section>
      </main>
    </div>
  )
}
