'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Shield, Mail, AlertTriangle, CheckCircle, Loader2 } from 'lucide-react'
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { Banner } from '@/components/ui/banner'

const grievanceTypes = [
  { value: 'access', label: 'Data Access Request' },
  { value: 'correction', label: 'Data Correction Request' },
  { value: 'erasure', label: 'Data Erasure Request' },
  { value: 'consent', label: 'Consent Withdrawal Issue' },
  { value: 'breach', label: 'Suspected Data Breach' },
  { value: 'marketing', label: 'Marketing / Email Issue' },
  { value: 'other', label: 'Other' },
]

export default function DpoPage() {
  const [form, setForm] = useState({ name: '', email: '', phone: '', grievance_type: '', description: '', website: '' })
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setSuccess(null)

    if (form.website) {
      setSuccess('GR-' + Date.now())
      setForm({ name: '', email: '', phone: '', grievance_type: '', description: '', website: '' })
      return
    }

    try {
      const res = await fetch('/api/dpdp/grievance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error?.message || data.message || 'Failed to submit')
      setSuccess(data.reference_number || data.id || 'GR-' + Date.now())
      setForm({ name: '', email: '', phone: '', grievance_type: '', description: '', website: '' })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to submit. Email hello@vayalabs.in')
    } finally {
      setLoading(false)
    }
  }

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
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground mb-2 flex items-center gap-3">
          <Shield className="h-8 w-8 text-primary" />
          Data Protection & Grievance
        </h1>
        <p className="text-sm text-muted-foreground mb-8">
          Under the Digital Personal Data Protection Act, 2023 (DPDP Act)
        </p>

        {/* DPO Contact Card */}
        <div className="rounded-xl border border-border bg-card p-6 mb-6">
          <h2 className="text-lg font-semibold text-foreground mb-4">Data Protection Officer</h2>
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground min-w-[120px]">Name</span>
              <span className="text-sm font-medium text-foreground">Deepak Achary</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground min-w-[120px]">Email</span>
              <a href="mailto:hello@vayalabs.in" className="text-sm text-primary hover:underline font-medium">
                hello@vayalabs.in
              </a>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground min-w-[120px]">Response Time</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 border border-primary/30 px-3 py-0.5 text-xs font-medium text-primary">
                <CheckCircle className="h-3 w-3" /> &lt; 72 hours
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground min-w-[120px]">Resolution SLA</span>
              <span className="text-sm text-foreground">90 days</span>
            </div>
          </div>
        </div>

        {/* Your Rights */}
        <div className="rounded-xl border border-border bg-card p-6 mb-6">
          <h2 className="text-lg font-semibold text-foreground mb-4">Your Rights (DPDP Act)</h2>
          <div className="space-y-4">
            {[
              { num: 1, title: 'Right to Access', desc: 'Request a copy of all personal data we hold about you.' },
              { num: 2, title: 'Right to Correction', desc: 'Request correction of inaccurate or incomplete data. We respond within 15 days.' },
              { num: 3, title: 'Right to Erasure', desc: 'Request deletion of your data. We export (optional), wait 48h, then erase your personal data. Records tax law requires a business to keep — invoices, transactions and GST records — are retained without your name, email or phone for 8 years, then deleted.' },
              { num: 4, title: 'Right to Grievance Redressal', desc: 'File a grievance below. Escalate to Data Protection Board of India if unsatisfied.' },
              { num: 5, title: 'Right to Withdraw Consent', desc: 'Withdraw consent for any feature in Settings > Privacy. Processing stops within 24 hours.' },
            ].map((right) => (
              <div key={right.num} className="flex gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 border border-primary/30 text-xs font-bold text-primary">
                  {right.num}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{right.title}</h3>
                  <p className="text-sm text-muted-foreground">{right.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Breach Notification */}
        <Banner className="p-6 mb-6 items-start gap-2">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <div>
            <h2 className="text-lg font-semibold text-foreground mb-2">Breach Notification Process</h2>
            <p className="text-sm text-foreground/80 mb-4">
              If you suspect a data breach involving your personal data (DPDP Act Section 8(6)):
            </p>
            <div className="space-y-4">
              {[
                { num: 1, title: 'Report', desc: 'Email hello@vayalabs.in with subject "SECURITY INCIDENT — [Your Name]"' },
                { num: 2, title: 'Acknowledgment', desc: 'We acknowledge receipt within 24 hours and begin investigation.' },
                { num: 3, title: 'Notification', desc: 'If breach is confirmed, we notify DPB India and affected users within 72 hours.' },
                { num: 4, title: 'Remediation', desc: 'We implement fixes and publish post-mortem within 14 days.' },
              ].map((step) => (
                <div key={step.num} className="flex gap-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-current/10 border border-current/30 text-xs font-bold">
                    {step.num}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">{step.title}</h3>
                    <p className="text-sm text-foreground/80">{step.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Banner>

        {/* Grievance Form */}
        <div className="rounded-xl border border-border bg-card p-6 mb-6">
          <h2 className="text-lg font-semibold text-foreground mb-1">File a Grievance</h2>
          <p className="text-sm text-muted-foreground mb-6">
            Under DPDP Act Section 14 — Right to Grievance Redressal
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="hidden" aria-hidden="true">
              <label htmlFor="website">Leave this field empty</label>
              <input
                id="website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="name" className="block text-sm font-medium text-foreground mb-1">Full Name</label>
              <input
                id="name"
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Your full name"
                className="w-full h-10 px-3 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-colors"
              />
            </div>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-foreground mb-1">Email Address</label>
              <input
                id="email"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="your@email.com"
                className="w-full h-10 px-3 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-colors"
              />
            </div>
            <div>
              <label htmlFor="phone" className="block text-sm font-medium text-foreground mb-1">Phone (optional)</label>
              <input
                id="phone"
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+91 98765 43210"
                className="w-full h-10 px-3 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-colors"
              />
            </div>
            <div>
              <label htmlFor="type" className="block text-sm font-medium text-foreground mb-1">Grievance Type</label>
              <select
                id="type"
                required
                value={form.grievance_type}
                onChange={(e) => setForm({ ...form, grievance_type: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-colors"
              >
                <option value="">Select type...</option>
                {grievanceTypes.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="description" className="block text-sm font-medium text-foreground mb-1">Description</label>
              <textarea
                id="description"
                required
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Please describe your grievance in detail..."
                rows={4}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-colors resize-vertical"
              />
            </div>

            {error && (
              <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-3 text-sm text-destructive">
                {error}
              </div>
            )}

            {success && (
              <div className="rounded-lg bg-primary/10 border border-primary/30 p-3">
                <p className="text-sm font-medium text-primary">
                  Grievance Received ✓
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  Reference: {success}. We will respond within 72 hours. Expected resolution: 90 days.
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 h-10 px-6 rounded-lg bg-primary text-primary-foreground font-medium text-sm hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
              {loading ? 'Submitting...' : 'Submit Grievance'}
            </button>
          </form>

          <p className="text-xs text-muted-foreground mt-4">
            If unsatisfied with the outcome, escalate to{' '}
            <strong className="text-foreground">Data Protection Board of India</strong> at{' '}
            <a href="https://complaints.dpbi.gov.in" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
              complaints.dpbi.gov.in
            </a>.
          </p>
        </div>
      </main>
    </div>
  )
}
