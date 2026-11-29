'use client'

import { createContext, useContext, useState, useEffect, useMemo, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { api, getOrgId, selectFirstWorkspace } from '@/lib/api-client'

interface Subscription {
  can_access: boolean
  status: string
  error?: string
  warning?: string
  trial_end?: string
  period_end?: string
  days_overdue?: number
  usage?: number
  limit?: number
}

interface SubscriptionContextValue {
  subscription: Subscription | null
  loading: boolean
}

const SubscriptionContext = createContext<SubscriptionContextValue>({ subscription: null, loading: true })

export function useSubscription() {
  return useContext(SubscriptionContext)
}

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const [subscription, setSubscription] = useState<Subscription | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    async function check() {
      try {
        const supabase = createClient()
        const { data: { session } } = await supabase.auth.getSession()
        if (!session || cancelled) return

        // Ensure org is selected
        let orgId = getOrgId()
        if (!orgId) {
          orgId = await selectFirstWorkspace()
        }
        if (!orgId) {
          if (!cancelled) setSubscription({ can_access: false, status: 'no_workspace', error: 'No workspace found' })
          return
        }

        const data = await api.get('/subscription') as { subscription_tier: string; status: string; trial_end?: string }
        if (!cancelled) setSubscription({
          can_access: data.subscription_tier !== 'FREE' || data.status === 'trial',
          status: data.status,
          trial_end: data.trial_end,
          // Chitragupta subscription doesn't have all these fields yet
          error: undefined,
          warning: undefined,
        })
      } catch (err) {
        console.error('Subscription check failed:', err)
        if (!cancelled) setSubscription({ can_access: false, status: 'error', error: 'Failed to check subscription' })
      }
      if (!cancelled) setLoading(false)
    }
    check()
    return () => { cancelled = true }
  }, [])

  const value = useMemo(() => ({ subscription, loading }), [subscription, loading])

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>
}