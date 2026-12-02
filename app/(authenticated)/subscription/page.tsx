'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getApiUrl } from '@/lib/utils'
import { useSubscription } from '@/lib/subscription-context'
import { PRICING, TRIAL_DAYS, TRIAL_INVOICE_LIMIT, formatInr, annualMonthlyEquivalent, annualSavingMonths } from '@/lib/pricing'
import { getMerchantId } from '@/lib/merchant-id'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Loader2, AlertCircle, CheckCircle, Clock, CreditCard } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import PlanFeature from '@/components/shared/plan-feature'

export default function SubscriptionPage() {
  const { subscription } = useSubscription()
  const [paying, setPaying] = useState(false)

  // Payment details render only when they are actually configured. This page
  // used to hardcode a UPI id, an account number and an IFSC, and all three
  // were placeholders. A payment page showing a plausible but wrong account is
  // the worst possible place to be approximately correct — the money goes
  // nowhere. Unset means we say so rather than print a fake one.
  const upiId = process.env.NEXT_PUBLIC_PAYMENT_UPI_ID
  const bankAccount = process.env.NEXT_PUBLIC_PAYMENT_BANK_ACCOUNT
  const bankIfsc = process.env.NEXT_PUBLIC_PAYMENT_BANK_IFSC
  const paymentDetailsConfigured = Boolean(upiId && bankAccount && bankIfsc)

  // ---------------------------------------------------------------------------
  // ONLINE PAYMENTS ARE ENABLED (2026-11-08)
  //
  // Razorpay checkout is enabled for monthly and annual subscriptions.
  // The amount is derived from PRICING in lib/pricing.ts (single source of truth).
  // The API's payments route validates the plan and creates the order server-side.
  // ---------------------------------------------------------------------------

  const razorpayKeysSet = Boolean(process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID)

  async function loadRazorpayScript(): Promise<boolean> {
    if (window.Razorpay) return true
    return new Promise((resolve) => {
      const script = document.createElement('script')
      script.src = 'https://checkout.razorpay.com/v1/checkout.js'
      script.onload = () => resolve(true)
      script.onerror = () => resolve(false)
      document.body.appendChild(script)
    })
  }

  const [period, setPeriod] = useState<'monthly' | 'annual'>('monthly')
  const [utr, setUtr] = useState('')

  async function handleManualNotify() {
    if (!utr.trim()) {
      toast.error('Enter the UTR / bank transaction id first.')
      return
    }
    setPaying(true)
    try {
      const session = (await createClient().auth.getSession()).data.session
      if (!session) throw new Error('Not signed in')
      const res = await fetch(getApiUrl('/payments/manual/manual-notify'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({ period, utr: utr.trim() })
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      setUtr('')
      toast.success('Request submitted. Admin will verify your payment.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit payment request')
    } finally {
      setPaying(false)
    }
  }

  async function handlePayment() {
    if (!razorpayKeysSet) {
      toast.error('Online payments are not configured. Please use manual payment.')
      return
    }
    setPaying(true)
    try {
      const scriptLoaded = await loadRazorpayScript()
      if (!scriptLoaded) {
        toast.error('Failed to load payment gateway. Please try again.')
        return
      }

      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()
      // The session user id is the `users.id` uuid (local auth since
      // 2026-12-01).
      const merchantId = await getMerchantId()
      const { data: subData } = await supabase
        .from('merchant_subscriptions')
        .select('id')
        .eq('merchant_id', merchantId ?? '')
        .single()

      const orderResponse = await fetch(getApiUrl('/payments/create-order'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
        body: JSON.stringify({
          subscription_id: subData?.id || '',
          amount: PRICING.monthlyPrice * 100, // paise
        })
      })
      const order = await orderResponse.json()
      if (order.error) throw new Error(order.error)

      const razorpay = new window.Razorpay({
        key: order.key_id!,
        amount: order.amount,
        currency: order.currency,
        name: 'Bepara',
        description: `Monthly Subscription - ₹${formatInr(PRICING.monthlyPrice)}`,
        order_id: order.razorpay_order_id,
        prefill: {
          name: session?.user.user_metadata?.full_name || '',
          email: session?.user.email || ''
        },
        theme: { color: '#059669' },
        handler: async function (response) {
          try {
            const verifyRes = await fetch(getApiUrl('/payments/verify'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature
              })
            })
            const verify = await verifyRes.json()
            if (verify.error) throw new Error(verify.error)
            toast.success('Payment successful! Your subscription is now active.')
            const subRes = await fetch(getApiUrl('/subscription/check'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
              // merchant_id is intentionally not sent: the API derives the tenant from the
              // verified token in authMiddleware, and a client-supplied one would
              // be ignored at best.
              body: JSON.stringify({})
            })
            const sub = await subRes.json()
            if (sub.can_access !== undefined) window.location.reload()
          } catch (err) {
            if (process.env.NODE_ENV !== 'production') console.error('Payment verification failed:', err)
            toast.error('Payment verification failed. Please contact support.')
          }
        },
        modal: {
          ondismiss: function () {
            setPaying(false)
          }
        }
      })

      razorpay.open()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Payment failed')
      setPaying(false)
    }
  }

  if (!subscription) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'trial': return 'text-primary bg-primary/10 border-primary/20'
      case 'active': return 'text-primary bg-primary/10 border-primary/20'
      case 'overdue': return 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20'
      case 'suspended': return 'text-red-600 dark:text-red-400 bg-red-500/10 border-red-500/20'
      default: return 'text-muted-foreground bg-muted border-border'
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'trial': return <Clock className="h-5 w-5" />
      case 'active': return <CheckCircle className="h-5 w-5" />
      case 'overdue': return <AlertCircle className="h-5 w-5" />
      case 'suspended': return <AlertCircle className="h-5 w-5" />
      default: return <AlertCircle className="h-5 w-5" />
    }
  }

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <PageHeader
        title="Subscription"
        description="Manage your billing and subscription plan"
      />

      {subscription && (
        <Card className="border-border rounded-lg bg-background">
          <div className="p-3 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-2">
            <CreditCard className="h-3.5 w-3.5 text-primary" />
            Current Status
          </div>
          <CardContent className="p-5">
            <div className="flex items-center gap-4 mb-6">
              <div className={`p-3 rounded-lg border ${getStatusColor(subscription.status)}`}>
                {getStatusIcon(subscription.status)}
              </div>
              <div>
                <div className="text-lg font-bold text-foreground capitalize">{subscription.status}</div>
                {subscription.trial_end && new Date(subscription.trial_end) > new Date() && (
                  <div className="text-sm text-muted-foreground">
                    Trial ends on {new Date(subscription.trial_end).toLocaleDateString()}
                  </div>
                )}
                {subscription.days_overdue && (
                  <div className="text-sm text-amber-600 dark:text-amber-400 font-medium">
                    {subscription.days_overdue} days overdue
                  </div>
                )}
              </div>
            </div>

            {subscription.warning && (
              <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-4 mb-6">
                <p className="text-sm text-amber-600 dark:text-amber-400 font-medium">{subscription.warning}</p>
              </div>
            )}

            {subscription.error && (
              <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-4 mb-6">
                <p className="text-sm text-red-600 dark:text-red-400 font-medium">{subscription.error}</p>
              </div>
            )}

            {subscription.usage !== undefined && subscription.limit !== undefined && (
              <div className="bg-muted/40 border border-border/60 rounded-lg p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-foreground">
                    {subscription.status === 'trial' ? 'Invoices in your trial' : 'Invoices this month'}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {subscription.limit === -1 ? (
                      'Unlimited'
                    ) : (
                      `${subscription.usage} / ${subscription.limit}`
                    )}
                  </span>
                </div>
                {subscription.status === 'trial' && (
                  <p className="mb-3 text-xs text-muted-foreground">
                    Your trial runs for {TRIAL_DAYS} days or {TRIAL_INVOICE_LIMIT} invoices, whichever ends first.
                  </p>
                )}
                {subscription.limit > 0 && (
                  <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        (subscription.usage / subscription.limit) >= 0.9
                          ? 'bg-red-500'
                          : (subscription.usage / subscription.limit) >= 0.7
                          ? 'bg-amber-500'
                          : 'bg-primary'
                      }`}
                      style={{ width: `${Math.min((subscription.usage / subscription.limit) * 100, 100)}%` }}
                    />
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6">
        <Card className="border-primary/40 rounded-lg bg-primary/[0.02]">
          <CardHeader>
            <CardTitle className="text-sm font-bold text-foreground">
              Paid Plan — pay via UPI / Bank Transfer
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Billing period">
              <button
                type="button"
                role="radio"
                aria-checked={period === 'monthly'}
                onClick={() => setPeriod('monthly')}
                className={`rounded-lg border p-4 text-left transition-all ${period === 'monthly' ? 'border-primary bg-primary/5' : 'border-border bg-background hover:border-primary/40'}`}
              >
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Monthly</p>
                <p className="text-2xl font-bold text-foreground font-mono tabular-nums">
                  ₹{formatInr(PRICING.monthlyPrice)}<span className="text-xs font-normal text-muted-foreground">/mo</span>
                </p>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={period === 'annual'}
                onClick={() => setPeriod('annual')}
                className={`rounded-lg border p-4 text-left transition-all ${period === 'annual' ? 'border-primary bg-primary/5' : 'border-border bg-background hover:border-primary/40'}`}
              >
                <p className="text-xs font-bold uppercase tracking-wider text-primary">Annual · Best Value</p>
                <p className="text-2xl font-bold text-foreground font-mono tabular-nums">
                  ₹{formatInr(PRICING.annualPrice)}<span className="text-xs font-normal text-muted-foreground">/yr</span>
                </p>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {annualSavingMonths()} months free — ₹{formatInr(annualMonthlyEquivalent())}/mo equivalent
                </p>
              </button>
            </div>
            <p className="text-center text-[11px] text-muted-foreground">
              All prices include {PRICING.gstRate}% GST &mdash; {formatInr(PRICING.monthlyPrice)} is what you pay.
            </p>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <PlanFeature>Unlimited invoices</PlanFeature>
              <PlanFeature>Unlimited purchases</PlanFeature>
              <PlanFeature>Stock management</PlanFeature>
              <PlanFeature>Reports & analytics</PlanFeature>
              <PlanFeature>Excel export &amp; full backup</PlanFeature>
            </ul>
            <div className="text-center p-6 bg-muted rounded-lg space-y-4">
              {subscription?.status === 'active' ? (
                <div className="flex flex-col items-center gap-3">
                  <CheckCircle className="h-12 w-12 text-primary" />
                  <p className="text-sm font-bold text-primary">Active</p>
                  <p className="text-xs text-muted-foreground">Your subscription is active</p>
                </div>
              ) : (
                <>
                  {period === 'monthly' && razorpayKeysSet && (
                    <div className="space-y-4 mb-4">
                      <div className="text-center py-2">
                        <CreditCard className="h-10 w-10 text-primary mx-auto mb-3" />
                        <p className="text-sm font-bold text-foreground">
                          Pay ₹{formatInr(PRICING.monthlyPrice)} via Razorpay
                        </p>
                      </div>
                      <Button
                        onClick={handlePayment}
                        disabled={paying || !razorpayKeysSet}
                        className="w-full h-12 rounded-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90 transition-all"
                      >
                        {paying ? (
                          <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                          <span className="text-lg">Pay ₹{formatInr(PRICING.monthlyPrice)} / month</span>
                        )}
                      </Button>
                      <p className="text-[10px] text-muted-foreground text-center">Secure payment via Razorpay (UPI, Card, NetBanking, Wallets)</p>
                      <hr className="border-border my-2" />
                      <p className="text-xs text-muted-foreground text-center">Or pay manually via UPI / Bank Transfer below</p>
                    </div>
                  )}

                  <div className="py-2">
                    <Clock className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                    <p className="text-sm font-bold text-foreground">
                      Transfer ₹{formatInr(period === 'annual' ? PRICING.annualPrice : PRICING.monthlyPrice)} to the account below
                    </p>
                    {period === 'annual' && (
                      <p className="text-xs text-muted-foreground mt-1">Pay once, use for 12 months — no auto-renewal</p>
                    )}
                  </div>

                  {paymentDetailsConfigured ? (
                    <div className="bg-background rounded-lg p-4 border border-border text-left space-y-2">
                      <p className="text-xs font-mono text-foreground break-all">
                        UPI: <span className="font-bold">{upiId}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        A/C: <span className="text-foreground">{bankAccount}</span> &middot; IFSC: <span className="text-foreground">{bankIfsc}</span>
                      </p>
                    </div>
                  ) : (
                    <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-4 text-left">
                      <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                        Payment details are not published on this page yet. Email{' '}
                        <a href="mailto:hello@vayalabs.in" className="font-bold underline underline-offset-2">hello@vayalabs.in</a>{' '}
                        and we will send you the UPI or bank details along with your invoice.
                      </p>
                    </div>
                  )}

                  <input
                    value={utr}
                    onChange={(e) => setUtr(e.target.value)}
                    placeholder="UTR / bank transaction id"
                    autoComplete="off"
                    className="w-full h-10 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground placeholder:text-muted-foreground"
                  />

                  <Button
                    onClick={() => handleManualNotify()}
                    disabled={paying}
                    variant="outline"
                    className="w-full h-10 rounded-lg font-bold border-primary/40 hover:bg-primary/5 transition-all"
                  >
                    {paying ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <span className="text-primary">I&apos;ve Paid — Verify</span>
                    )}
                  </Button>
                  <p className="text-[10px] text-muted-foreground">Admin will verify within 24 hours</p>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

    </div>
  )
}
