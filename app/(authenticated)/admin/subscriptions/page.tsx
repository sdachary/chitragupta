'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { fetchWithAuth } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Loader2, Search, CheckCircle, Calendar, Shield, Banknote } from 'lucide-react'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { PageHeader } from '@/components/ui/page-header'
import { TRIAL_DAYS } from '@/lib/pricing'

// A shop's subscription, as the API returns it. The live model is on
// `workspaces` (subscription_tier / subscription_status / trial_end); the
// merchant_profile and merchant_subscriptions tables this panel used to read
// are bepara leftovers with no rows (KAN-125).
interface MerchantSubscription {
  workspace_id: string
  shop_name: string
  owner_name: string | null
  owner_email: string | null
  tier: string
  status: string | null
  trial_end: string | null
  period_end: string | null
  created_at: string
}

interface PendingManualOrder {
  id: string
  workspace_id: string
  tier: string
  billing_cycle: string
  amount: number
  utr: string | null
  status: string
  created_at: string
  business?: { id: string; name: string } | null
}

export default function AdminSubscriptionsPage() {
  const [merchants, setMerchants] = useState<MerchantSubscription[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [pendingOrders, setPendingOrders] = useState<PendingManualOrder[]>([])
  const router = useRouter()

  useEffect(() => {
    async function checkAdminAccess() {
      // The admin routes are gated server-side (users.is_admin or the
      // ADMIN_EMAILS allow-list), so the panel asks for the list and lets the
      // server decide. The browser used to read merchant_profile.is_admin and
      // call /account/role — a route that does not exist.
      const res = await fetchWithAuth('/api/v1/admin/subscriptions')
      if (res.status === 401) {
        router.push('/auth/login')
        return
      }
      if (res.status === 403) {
        toast.error('Access denied. Admin only.')
        router.push('/dashboard')
        return
      }
      if (!res.ok) {
        toast.error('Could not verify admin access.')
        setLoading(false)
        return
      }

      setIsAdmin(true)
      await fetchMerchants()
      await fetchPendingOrders()
    }
    checkAdminAccess()
  }, [router])

  async function fetchMerchants() {
    setLoading(true)
    try {
      const res = await fetchWithAuth('/api/v1/admin/subscriptions')
      if (!res.ok) throw new Error(await res.text())
      const { subscriptions } = await res.json()
      setMerchants(subscriptions || [])
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to fetch merchants:', error)
      }
      toast.error('Failed to load merchant subscriptions')
    } finally {
      setLoading(false)
    }
  }

  async function updateSubscription(workspaceId: string, updates: Record<string, string | number | undefined>) {
    try {
      const res = await fetchWithAuth(`/api/v1/admin/subscriptions/${workspaceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      })
      if (!res.ok) throw new Error(await res.text())
      toast.success('Subscription updated')
      fetchMerchants()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to update subscription:', err)
      }
      toast.error(err instanceof Error ? err.message : 'Failed to update subscription')
    }
  }

  // The tier is load-bearing, not cosmetic: a paying shop must be on PAID, or
  // the daily transaction cap keeps applying to it.
  async function activateSubscription(workspaceId: string) {
    await updateSubscription(workspaceId, { tier: 'PAID', status: 'active', reason: 'admin_activation' })
  }

  // 14 is TRIAL_DAYS from lib/pricing. Defaulting to 7 here was how the
  // database ended up with a 7-day trial while the pricing config said 14.
  async function extendTrial(workspaceId: string, days: number = TRIAL_DAYS) {
    await updateSubscription(workspaceId, { tier: 'FREE', trial_days: days, reason: 'admin_trial_extension' })
  }

  async function fetchPendingOrders() {
    try {
      const res = await fetchWithAuth('/api/v1/admin/payment-requests')
      if (!res.ok) return
      const { requests } = await res.json()
      setPendingOrders(requests || [])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to load pending payments:', err)
      }
    }
  }

  async function confirmManualPayment(requestId: string) {
    try {
      const res = await fetchWithAuth(`/api/v1/admin/payment-requests/${requestId}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve' }),
      })
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()

      toast.success(data.message || 'Payment confirmed & subscription activated')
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
    m.owner_email?.toLowerCase().includes(search.toLowerCase())
  )

  const getStatusBadge = (status: string | null) => {
    const colors: Record<string, string> = {
      trial: 'bg-primary/10 text-primary border border-primary/20',
      active: 'bg-primary/10 text-primary border border-primary/20',
      overdue: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20',
      suspended: 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
    }
    return (
      <Badge variant="outline" className={`${colors[status || ''] || 'bg-muted text-muted-foreground border border-border'} font-bold uppercase tracking-wider text-[10px]`}>
        {status || 'trial'}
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
                    <tr key={o.id} className="border-b border-border hover:bg-accent">
                      <td className="p-4">
                        <div>
                          <p className="text-sm font-bold text-foreground">{o.business?.name || '—'}</p>
                          <p className="text-xs text-muted-foreground">{o.workspace_id.slice(0, 8)}</p>
                        </div>
                      </td>
                      <td className="p-4">
                        <Badge variant="outline" className="font-bold uppercase tracking-wider text-[10px]">
                          {o.billing_cycle === 'annual' ? 'Annual' : 'Monthly'}
                        </Badge>
                      </td>
                      <td className="p-4 text-xs text-foreground font-mono font-bold">
                        ₹{Number(o.amount).toLocaleString('en-IN')}
                      </td>
                      <td className="p-4 text-xs text-foreground font-mono break-all">
                        {o.utr || <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="p-4 text-xs text-muted-foreground">
                        {o.created_at ? format(new Date(o.created_at), 'dd MMM yyyy hh:mm a') : '-'}
                      </td>
                      <td className="p-4">
                        <Button
                          size="sm"
                          className="h-7 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-bold"
                          onClick={() => confirmManualPayment(o.id)}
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
                  <tr key={m.workspace_id} className="border-b border-border hover:bg-accent">
                    <td className="p-4">
                      <div>
                        <p className="text-sm font-bold text-foreground">{m.owner_name || m.shop_name}</p>
                        <p className="text-xs text-muted-foreground">{m.shop_name}</p>
                        <p className="text-[10px] text-muted-foreground">{m.owner_email}</p>
                      </div>
                    </td>
                    <td className="p-4">{getStatusBadge(m.status)}</td>
                    <td className="p-4 text-xs text-muted-foreground">
                      {m.trial_end ? format(new Date(m.trial_end), 'dd MMM yyyy') : '-'}
                    </td>
                    <td className="p-4 text-xs text-muted-foreground">
                      {m.period_end ? format(new Date(m.period_end), 'dd MMM yyyy') : '-'}
                    </td>
                    <td className="p-4">
                      <div className="flex gap-2">
                        {m.tier !== 'PAID' && (
                          <Button
                            size="sm"
                            className="h-7 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-bold"
                            onClick={() => activateSubscription(m.workspace_id)}
                          >
                            <CheckCircle className="h-3 w-3 mr-1 text-primary-foreground" />
                            Activate Paid
                          </Button>
                        )}
                        {m.tier !== 'FREE' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => extendTrial(m.workspace_id)}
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
