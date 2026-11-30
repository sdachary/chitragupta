'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Loader2, Search, CheckCircle, Calendar, Shield, Banknote } from 'lucide-react'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { PageHeader } from '@/components/ui/page-header'
import { getApiUrl } from '@/lib/utils'
import { TRIAL_DAYS } from '@/lib/pricing'

interface MerchantSubscription {
  merchant_id: string
  owner_name: string
  shop_name: string
  email: string
  status: string
  trial_end: string
  current_period_end: string
  last_payment_date: string
  created_at: string
}

interface PendingManualOrder {
  order_id: string
  merchant_id: string
  owner_name: string
  shop_name: string
  amount: number
  currency: string
  period: string
  utr: string | null
  requested_at: string
}

export default function AdminSubscriptionsPage() {
  const [merchants, setMerchants] = useState<MerchantSubscription[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [pendingOrders, setPendingOrders] = useState<PendingManualOrder[]>([])
  const router = useRouter()
  // Memoized: createClient() returns a new Proxy every call, and checkAdminAccess
  // below lists `supabase` in its deps. A bare client re-ran that effect on every
  // render — an unbounded loop that hammered /api/auth/get-session until
  // better-auth rate-limited it (429), which `getUser()` reports as `user: null`
  // and bounced a valid admin session to the login page.
  const supabase = useMemo(() => createClient(), [])

  useEffect(() => {
    async function checkAdminAccess() {
      const { data: { user }, error } = await supabase.auth.getUser()

      // A failed lookup (429, network, 5xx) is not proof the session is gone.
      // Only a clean "no user" means signed out — otherwise a transient error
      // logs a valid account out of the page.
      if (!user) {
        if (error) return
        router.push('/auth/login')
        return
      }

      const { data: profile } = await supabase
        .from('merchant_profile')
        .select('is_admin')
        .eq('auth_user_id', user.id)
        .single()

      // DB flag OR backend-resolved admin (ADMIN_EMAILS allowlist lives
      // server-side). Same OR rule the API middleware uses, so an env-granted
      // admin is not bounced by a stale is_admin column.
      let allowed = !!profile?.is_admin
      if (!allowed) {
        try {
          const { data: { session } } = await supabase.auth.getSession()
          if (session?.access_token) {
            const r = await fetch(getApiUrl('/account/role'), {
              headers: { Authorization: `Bearer ${session.access_token}` },
            })
            if (r.ok) allowed = !!(await r.json())?.isAdmin
          }
        } catch { /* fall through to denial */ }
      }

      if (!allowed) {
        toast.error('Access denied. Admin only.')
        router.push('/dashboard')
        return
      }
      
      setIsAdmin(true)
      await fetchMerchants()
      await fetchPendingOrders()
    }
    checkAdminAccess()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, router])

  async function fetchMerchants() {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .rpc('get_all_merchant_subscriptions')

      if (error) throw error
      setMerchants(data || [])
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to fetch merchants:', error)
      }
      toast.error('Failed to load merchant subscriptions')
    } finally {
      setLoading(false)
    }
  }

  async function updateSubscription(merchantId: string, updates: Record<string, string | undefined>) {
    try {
      const { error } = await supabase
        .from('merchant_subscriptions')
        .update(updates)
        .eq('merchant_id', merchantId)

      if (error) throw error
      toast.success('Subscription updated')
      fetchMerchants()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to update subscription:', err)
      }
      toast.error('Failed to update subscription')
    }
  }

  // plan_tier is load-bearing, not cosmetic. billing.js only skips the
  // check_invoice_limit call when plan_tier is 'paid', so activating without it
  // left a paying merchant capped at 100 invoices for the whole subscription —
  // and the panel showed them as Active, so nothing looked wrong.
  async function activateSubscription(merchantId: string, months: number = 12) {
    const now = new Date()
    const periodEnd = new Date(now.setMonth(now.getMonth() + months))

    await updateSubscription(merchantId, {
      status: 'active',
      plan_tier: 'paid',
      billing_period: months >= 12 ? 'annual' : 'monthly',
      current_period_start: new Date().toISOString(),
      current_period_end: periodEnd.toISOString(),
      last_payment_date: new Date().toISOString(),
      updated_at: new Date().toISOString()
    })
  }

  // 14 is TRIAL_DAYS from lib/pricing. Defaulting to 7 here was how the
  // database ended up with a 7-day trial while the pricing config said 14.
  async function extendTrial(merchantId: string, days: number = TRIAL_DAYS) {
    const trialEnd = new Date()
    trialEnd.setDate(trialEnd.getDate() + days)

    await updateSubscription(merchantId, {
      status: 'trial',
      plan_tier: 'free',
      trial_end: trialEnd.toISOString(),
      updated_at: new Date().toISOString()
    })
  }

  async function fetchPendingOrders() {
    try {
      const { data, error } = await supabase.rpc('get_pending_manual_payments')
      if (error) throw error
      setPendingOrders(data || [])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to load pending payments:', err)
      }
    }
  }

  async function confirmManualPayment(orderId: string) {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) throw new Error('Not signed in')

      const res = await fetch(getApiUrl('/payments/manual/manual-confirm'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({ order_id: orderId })
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)

      toast.success('Payment confirmed & subscription activated')
      await fetchPendingOrders()
      await fetchMerchants()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to confirm payment:', err)
      }
      toast.error(err instanceof Error ? err.message : 'Failed to confirm payment')
    }
  }

  const filteredMerchants = merchants.filter(m =>
    m.owner_name?.toLowerCase().includes(search.toLowerCase()) ||
    m.shop_name?.toLowerCase().includes(search.toLowerCase()) ||
    m.email?.toLowerCase().includes(search.toLowerCase())
  )

  const getStatusBadge = (status: string) => {
    const colors: Record<string, string> = {
      trial: 'bg-primary/10 text-primary border border-primary/20',
      active: 'bg-primary/10 text-primary border border-primary/20',
      overdue: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20',
      suspended: 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
    }
    return (
      <Badge variant="outline" className={`${colors[status] || 'bg-muted text-muted-foreground border border-border'} font-bold uppercase tracking-wider text-[10px]`}>
        {status}
      </Badge>
    )
  }

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <Shield className="h-12 w-12 text-red-600 dark:text-red-400 mx-auto mb-4" />
          <p className="text-lg font-bold text-foreground">Access Denied</p>
          <p className="text-sm text-muted-foreground">Admin access required</p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <PageHeader
        title="Subscription Management"
        description="Manage merchant subscriptions and billing"
        actions={
          <Button onClick={fetchMerchants} variant="outline" size="sm" aria-label="Refresh">
            Refresh
          </Button>
        }
      />

      <div className="relative w-64">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="Search merchants..."
          aria-label="Search merchants"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>

      {pendingOrders.length > 0 && (
        <Card className="border-amber-500/30 rounded-lg overflow-hidden bg-background">
          <CardContent className="p-0">
            <div className="p-3 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-2 bg-amber-500/5">
              <Banknote className="h-3.5 w-3.5 text-primary" />
              Pending Manual Payments ({pendingOrders.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Merchant</th>
                    <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Plan</th>
                    <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Amount</th>
                    <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">UTR</th>
                    <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Requested</th>
                    <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingOrders.map((o) => (
                    <tr key={o.order_id} className="border-b border-border hover:bg-accent">
                      <td className="p-4">
                        <div>
                          <p className="text-sm font-bold text-foreground">{o.owner_name}</p>
                          <p className="text-xs text-muted-foreground">{o.shop_name}</p>
                        </div>
                      </td>
                      <td className="p-4">
                        <Badge variant="outline" className="font-bold uppercase tracking-wider text-[10px]">
                          {o.period === 'manual_annual' ? 'Annual' : 'Monthly'}
                        </Badge>
                      </td>
                      <td className="p-4 text-xs text-foreground font-mono font-bold">
                        ₹{o.amount.toLocaleString('en-IN')}
                      </td>
                      <td className="p-4 text-xs text-foreground font-mono break-all">
                        {o.utr || <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="p-4 text-xs text-muted-foreground">
                        {o.requested_at ? format(new Date(o.requested_at), 'dd MMM yyyy hh:mm a') : '-'}
                      </td>
                      <td className="p-4">
                        <Button
                          size="sm"
                          className="h-7 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-bold"
                          onClick={() => confirmManualPayment(o.order_id)}
                        >
                          <CheckCircle className="h-3 w-3 mr-1 text-primary-foreground" />
                          Confirm Paid
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-border rounded-lg overflow-hidden bg-background">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Merchant</th>
                  <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Status</th>
                  <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Trial Ends</th>
                  <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Period Ends</th>
                  <th className="text-left p-4 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredMerchants.map((m) => (
                  <tr key={m.merchant_id} className="border-b border-border hover:bg-accent">
                    <td className="p-4">
                      <div>
                        <p className="text-sm font-bold text-foreground">{m.owner_name}</p>
                        <p className="text-xs text-muted-foreground">{m.shop_name}</p>
                        <p className="text-[10px] text-muted-foreground">{m.email}</p>
                      </div>
                    </td>
                    <td className="p-4">{getStatusBadge(m.status)}</td>
                    <td className="p-4 text-xs text-muted-foreground">
                      {m.trial_end ? format(new Date(m.trial_end), 'dd MMM yyyy') : '-'}
                    </td>
                    <td className="p-4 text-xs text-muted-foreground">
                      {m.current_period_end ? format(new Date(m.current_period_end), 'dd MMM yyyy') : '-'}
                    </td>
                    <td className="p-4">
                      <div className="flex gap-2">
                        {(m.status === 'trial' || m.status === 'overdue' || m.status === 'suspended') && (
                          <>
                            <Button
                              size="sm"
                              className="h-7 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-bold"
                              onClick={() => activateSubscription(m.merchant_id, 12)}
                            >
                              <CheckCircle className="h-3 w-3 mr-1 text-primary-foreground" />
                              Activate Annual
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => activateSubscription(m.merchant_id, 1)}
                            >
                              Activate Monthly
                            </Button>
                          </>
                        )}
                        {m.status !== 'trial' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => extendTrial(m.merchant_id)}
                          >
                            <Calendar className="h-3 w-3 mr-1" />
                            Extend Trial
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredMerchants.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-sm text-muted-foreground">
                      No merchants found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
