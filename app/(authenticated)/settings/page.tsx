'use client'

import { useEffect, useState, useMemo } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { Save, User, Building2, Loader2, ShieldCheck, Mail, Phone, MapPin, BadgeCheck, Globe, Lock, Download, Trash2, Clock, Key, Shield } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { PageHeader } from '@/components/ui/page-header'
import { Switch } from '@/components/ui/switch'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { getApiUrl } from '@/lib/utils'

const CONSENT_OPTIONS = [
  { feature: 'profile_storage', label: 'Store my business profile', desc: 'Name, address, GSTIN and contact details used for invoicing' },
  { feature: 'invoice_data', label: 'Generate and store invoices', desc: 'Invoice, GST and tax filing data processed on your behalf' },
  { feature: 'customer_data', label: 'Store customer details', desc: 'Buyer names and phone numbers from your invoices' },
  { feature: 'email_updates', label: 'Send product updates and offers', desc: 'Marketing emails about new features and subscriptions' },
]

interface MerchantProfile {
  id?: string
  shop_name: string
  owner_name: string
  address: string | null
  city: string | null
  pincode: string | null
  gstin: string | null
  phone: string | null
  alt_phone: string | null
  email: string
  created_at?: string
}

export default function SettingsPage() {
  const [profile, setProfile] = useState<MerchantProfile>({
    shop_name: '',
    owner_name: '',
    address: '',
    city: '',
    pincode: '',
    gstin: '',
    phone: '',
    alt_phone: '',
    email: ''
  })
  const [loading, setLoading] = useState(false)
  const [fetchLoading, setFetchLoading] = useState(true)
  const [consents, setConsents] = useState<Record<string, boolean>>({})
  const [savingConsent, setSavingConsent] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [deletion, setDeletion] = useState<{
    status: string
    purge_after?: string
    requested_at?: string
    cancelled_at?: string
  } | null>(null)
  const [deletionLoading, setDeletionLoading] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const supabase = useMemo(() => createClient(), [])

  useEffect(() => {
    async function fetchProfile() {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
          const { data } = await supabase
            .from('merchant_profile')
            .select('*')
            .eq('auth_user_id', user.id)
            .single()

          if (data) setProfile(data)
        }
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch profile:', error)
      } finally {
        setFetchLoading(false)
      }
    }
    fetchProfile()
  }, [supabase])

  useEffect(() => {
    async function fetchConsents() {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) return
        const { data } = await supabase
          .from('consent_records')
          .select('feature, granted')
          .eq('user_id', session.user.id)
        if (data) {
          const map: Record<string, boolean> = {}
          for (const row of data) map[row.feature] = row.granted
          setConsents(map)
        }
      } catch (e) {
        if (process.env.NODE_ENV !== 'production') console.warn('[settings] Failed to load consents:', e)
      }
    }
    fetchConsents()
  }, [supabase])

  async function toggleConsent(feature: string, granted: boolean) {
    setSavingConsent(feature)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const { error } = await supabase
        .from('consent_records')
        .update({ granted, updated_at: new Date().toISOString() })
        .eq('user_id', session.user.id)
        .eq('feature', feature)
      if (error) {
        toast.error(error.message)
      } else {
        setConsents(c => ({ ...c, [feature]: granted }))
        toast.success(granted ? 'Consent re-granted' : 'Consent withdrawn')
      }
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') console.warn('[settings] Consent update failed:', e)
      toast.error('Failed to update consent')
    } finally {
      setSavingConsent(null)
    }
  }

  async function handleExport() {
    setExporting(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        toast.error('Not signed in')
        return
      }
      const res = await fetch(getApiUrl('/export'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ format: 'json' }),
      })
      const body = await res.json()
      if (!res.ok || !body.success) throw new Error(body.error || 'Export failed')

      const blob = new Blob([JSON.stringify(body.data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `chitragupta-data-export-${new Date().toISOString().split('T')[0]}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Data export downloaded')
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') console.error('[settings] export failed:', e)
      toast.error(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setExporting(false)
    }
  }

  async function fetchDeletionStatus() {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch(getApiUrl('/account/deletion-status'), {
        headers: { 'Authorization': `Bearer ${session.access_token}` },
      })
      if (!res.ok) return
      const data = await res.json()
      setDeletion(data.status === 'none' ? null : data)
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') console.warn('[settings] deletion status fetch failed:', e)
    }
  }

  async function handleRequestDeletion() {
    setDeletionLoading(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch(getApiUrl('/account/request-deletion'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to schedule deletion')
      setConfirmDeleteOpen(false)
      toast.success(data.message || 'Deletion scheduled')
      await fetchDeletionStatus()
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') console.error('[settings] request deletion failed:', e)
      toast.error(e instanceof Error ? e.message : 'Failed to schedule deletion')
    } finally {
      setDeletionLoading(false)
    }
  }

  async function handleCancelDeletion() {
    setDeletionLoading(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch(getApiUrl('/account/cancel-deletion'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to cancel')
      toast.success('Deletion cancelled. Your account is safe.')
      await fetchDeletionStatus()
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') console.error('[settings] cancel deletion failed:', e)
      toast.error(e instanceof Error ? e.message : 'Failed to cancel deletion')
    } finally {
      setDeletionLoading(false)
    }
  }

  useEffect(() => {
    const loadDeletionStatus = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) return
        const res = await fetch(getApiUrl('/account/deletion-status'), {
          headers: { 'Authorization': `Bearer ${session.access_token}` },
        })
        if (!res.ok) return
        const data = await res.json()
        setDeletion(data.status === 'none' ? null : data)
      } catch (e) {
        if (process.env.NODE_ENV !== 'production') console.warn('[settings] deletion status fetch failed:', e)
      }
    }
    loadDeletionStatus()
  }, [supabase])

  async function handleSave() {
    if (!profile.shop_name || !profile.owner_name) {
      toast.error('Shop name and owner name are required')
      return
    }

    setLoading(true)
    const { data: { user } } = await supabase.auth.getUser()

    const { error } = await supabase
      .from('merchant_profile')
      .update(profile)
      .eq('auth_user_id', user?.id)

    if (error) {
      toast.error(error.message)
    } else {
      toast.success('Profile updated successfully')
      window.dispatchEvent(new CustomEvent('profile-updated'))
    }
    setLoading(false)
  }

  if (fetchLoading) {
    return (
      <div className="space-y-4 max-w-5xl mx-auto">
        <Skeleton className="h-10 w-48 rounded-xl" />
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Skeleton className="h-[500px] w-full rounded-2xl" />
          </div>
          <Skeleton className="h-[300px] w-full rounded-2xl" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      <PageHeader
        title="Store Preferences"
        description="Manage your identity, tax info, and store settings."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Card className="border-border rounded-lg bg-background overflow-hidden">
            <div className="px-5 py-3 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-2">
              <Building2 className="h-3.5 w-3.5 text-primary" />
              Store Identity
            </div>
            <CardContent className="p-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Business Legal Name</Label>
                  <Input
                    value={profile.shop_name}
                    onChange={(e) => setProfile({...profile, shop_name: e.target.value})}
                    className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-medium"
                    placeholder="Bepara Emporium"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Store Owner</Label>
                  <Input
                    value={profile.owner_name}
                    onChange={(e) => setProfile({...profile, owner_name: e.target.value})}
                    className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-medium"
                    placeholder="Full Name"
                  />
                </div>
              </div>

                <div className="relative">
                  <MapPin className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={profile.address || ''}
                    onChange={(e) => setProfile({...profile, address: e.target.value})}
                    className="h-9 pl-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-medium"
                    placeholder="Full business location"
                  />
                </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">City</Label>
                  <Input
                    value={profile.city || ''}
                    onChange={(e) => setProfile({...profile, city: e.target.value})}
                    className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-medium"
                    placeholder="e.g. Bengaluru"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">PIN code</Label>
                  <Input
                    value={profile.pincode || ''}
                    onChange={(e) => setProfile({...profile, pincode: e.target.value})}
                    className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-medium"
                    placeholder="6-digit PIN"
                    inputMode="numeric"
                    maxLength={6}
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">GSTIN Number</Label>
                  <Input
                    value={profile.gstin || ''}
                    onChange={(e) => setProfile({...profile, gstin: e.target.value})}
                    className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-bold uppercase font-mono"
                    placeholder="Tax Identifier"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Business Phone</Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      type="tel"
                      value={profile.phone || ''}
                      onChange={(e) => setProfile({...profile, phone: e.target.value})}
                      className="h-9 pl-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-medium"
                      placeholder="Primary contact"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Alternate Phone</Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      type="tel"
                      value={profile.alt_phone || ''}
                      onChange={(e) => setProfile({...profile, alt_phone: e.target.value})}
                      className="h-9 pl-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-medium"
                      placeholder="Optional alternate contact"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-border">
                <Button 
                  onClick={handleSave} 
                  disabled={loading} 
                  className="w-full h-11 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold transition-all"
                >
                  {loading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <div className="flex items-center gap-2">
                      <Save className="h-4 w-4 text-primary-foreground" />
                      Commit Preferences
                    </div>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border rounded-lg bg-background overflow-hidden">
            <div className="px-5 py-3 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" />
              Privacy & Consent
            </div>
            <CardContent className="p-5 space-y-4">
              <p className="text-xs text-muted-foreground leading-relaxed">
                Consents you gave at signup per the DPDP Act. Mandatory consents are required to
                operate your account; you can withdraw consent for updates and offers at any time.
              </p>
              <div className="space-y-2">
                {CONSENT_OPTIONS.map(opt => {
                  const granted = consents[opt.feature] !== false
                  const mandatory = opt.feature !== 'email_updates'
                  return (
                    <div key={opt.feature} className="flex items-start justify-between gap-4 py-2.5 border-b border-border last:border-0">
                      <div>
                        <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                          {opt.label}
                        </p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{opt.desc}</p>
                      </div>
                      {mandatory ? (
                        <div className="flex items-center gap-1.5 shrink-0 mt-0.5">
                          <Lock className="h-3 w-3 text-muted-foreground" />
                          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Required</span>
                        </div>
                      ) : (
                        <div className="shrink-0 mt-0.5">
                          <Switch
                            checked={granted}
                            disabled={savingConsent === opt.feature}
                            onCheckedChange={(v) => toggleConsent(opt.feature, v)}
                            aria-label={`${opt.label} consent`}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                To withdraw consent for stored data (profile, invoices, customers), request account
                deletion or file a grievance — see our privacy policy.
              </p>
            </CardContent>
          </Card>

          <Card className="border-border rounded-lg bg-background overflow-hidden">
            <div className="px-5 py-3 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-2">
              <Download className="h-3.5 w-3.5 text-primary" />
              Your Data & Privacy
            </div>
            <CardContent className="p-5 space-y-4">
              <div>
                <Button
                  variant="outline"
                  onClick={handleExport}
                  disabled={exporting}
                  className="w-full h-10 rounded-lg font-bold"
                >
                  {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  Export my data
                </Button>
                <p className="text-[11px] text-muted-foreground mt-1.5">
                  Download a JSON copy of your profile, invoices, stock, parties and payment history.
                </p>
              </div>

              <div className="border-t border-border pt-4">
                {deletion?.status === 'pending' ? (
                  <>
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3">
                      <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-foreground">Deletion scheduled</p>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                          Your account and data will be permanently deleted after the 48-hour
                          cooling-off period
                          {deletion.purge_after
                            ? ` on ${new Date(deletion.purge_after).toLocaleDateString('en-IN')} ${new Date(deletion.purge_after).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                            : ''}
                          . You can cancel until then.
                        </p>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleCancelDeletion}
                          disabled={deletionLoading}
                          className="h-8 text-xs font-bold"
                        >
                          {deletionLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          Cancel deletion
                        </Button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => setConfirmDeleteOpen(true)}
                      disabled={deletionLoading}
                      className="w-full h-10 rounded-lg font-bold text-red-600 dark:text-red-400 hover:text-red-600 hover:border-red-500/40"
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete account and data
                    </Button>
                    <p className="text-[11px] text-muted-foreground mt-1.5">
                      Permanent erasure of your profile and data after a 48-hour cooling-off period.
                      You can cancel any time before then.
                    </p>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="border-border rounded-lg bg-background overflow-hidden">
            <div className="px-5 py-3 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-2">
              <Key className="h-3.5 w-3.5 text-primary" />
              Two-Factor Authentication
            </div>
            <CardContent className="p-5 space-y-4">
              <p className="text-sm text-muted-foreground">
                Add an extra layer of security with TOTP-based 2FA. Requires a 6-digit code from
                your authenticator app (Google Authenticator, Authy, 1Password, etc.) on each login.
              </p>
              <Link
                href="/settings/2fa"
                className="inline-flex items-center gap-2 w-full h-10 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold transition-all"
              >
                <Shield className="h-4 w-4" />
                Manage 2FA
              </Link>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="border-border rounded-lg bg-background p-5">
            <div className="flex flex-col items-center text-center space-y-4">
              <div className="h-16 w-16 bg-muted rounded-lg flex items-center justify-center relative">
                <User className="h-8 w-8 text-muted-foreground" />
                <div className="absolute -bottom-1 -right-1 h-5 w-5 bg-primary border-2 border-background rounded-full flex items-center justify-center">
                  <ShieldCheck className="h-3 w-3 text-white" />
                </div>
              </div>
              <div>
                <h3 className="font-bold text-foreground">{profile.owner_name || 'Admin'}</h3>
                <div className="flex items-center gap-1.5 justify-center mt-1">
                  <BadgeCheck className="h-3 w-3 text-primary" />
                  <span className="text-[10px] font-bold text-primary uppercase tracking-widest">Verified Account</span>
                </div>
              </div>
              <div className="w-full pt-4 space-y-2 border-t border-border">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Mail className="h-3.5 w-3.5" />
                  <span className="text-xs font-medium">{profile.email}</span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Globe className="h-3.5 w-3.5" />
                  <span className="text-xs font-medium">IST (Standard Time)</span>
                </div>
              </div>
            </div>
          </Card>
          
          <div className="p-5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
            <p className="text-[10px] text-amber-600 dark:text-amber-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-2">
              <ShieldCheck className="h-3 w-3" /> Note on Privacy
            </p>
            <p className="text-xs text-amber-600 dark:text-amber-400 font-medium leading-relaxed">
              Your profile data is encrypted at rest. We use these details strictly for generating invoices and tax filings on your behalf.
            </p>
          </div>
        </div>
      </div>

      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Delete account and data?</DialogTitle>
            <DialogDescription>
              This permanently erases your profile, invoices, stock, parties and payment history
              after a <b>48-hour cooling-off period</b>. You can cancel the deletion any time
              before it executes. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirmDeleteOpen(false)} disabled={deletionLoading}>
              Keep my account
            </Button>
            <Button
              variant="destructive"
              onClick={handleRequestDeletion}
              disabled={deletionLoading}
            >
              {deletionLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              Schedule deletion
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
