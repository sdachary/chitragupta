'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { fetchWithAuth, resolveOrgId } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { X, ChevronRight, Store, Package, CheckCircle } from 'lucide-react'

const STEPS = [
  { id: 'profile', title: 'Set up your shop', icon: Store },
  { id: 'stock', title: 'Add your first item', icon: Package },
  { id: 'done', title: "You're all set", icon: CheckCircle },
]

export default function OnboardingWizard() {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  const [loading, setLoading] = useState(true)
  const [profile, setProfile] = useState({ shop_name: '', owner_name: '', phone: '' })
  const [item, setItem] = useState({ item_name: '', quantity: 0, selling_price: 0 })

  useEffect(() => {
    async function checkOnboarding() {
      try {
        const supabase = createClient()
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) { setLoading(false); return }

        // The profile is the workspace plus the caller's membership row plus
        // the GST block — `merchant_profile` was left behind in the legacy schema
        // schema by the 2026-11-29 fold, so reading it 404'd and the wizard
        // could never see a saved profile (KAN-125).
        const orgId = await resolveOrgId()
        if (!orgId) { setOpen(true); return }

        const res = await fetchWithAuth(`/api/v1/organizations/${orgId}/profile`)
        if (!res.ok) { setOpen(true); return }
        const { profile } = await res.json()

        const profileComplete = Boolean(profile?.shop_name && profile?.owner_name)
        if (!profileComplete) {
          setProfile({
            shop_name: profile?.shop_name || '',
            owner_name: profile?.owner_name || '',
            phone: profile?.phone || '',
          })
          setOpen(true)
        }
      } catch { /* API unreachable — defaults apply */ } finally { setLoading(false) }
    }
    checkOnboarding()
  }, [])

  if (loading || !open) return null

  const Step = STEPS[step]

  const handleNext = async () => {
    if (step === 0) {
      const orgId = await resolveOrgId()
      if (orgId) {
        await fetchWithAuth(`/api/v1/organizations/${orgId}/profile`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shop_name: profile.shop_name,
            owner_name: profile.owner_name,
            phone: profile.phone,
          }),
        })
      }
    }
    if (step < STEPS.length - 1) setStep(s => s + 1)
    else setOpen(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <Card className="w-full max-w-lg mx-4">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Step.icon className="h-5 w-5 text-primary" />
              <CardTitle className="text-lg">{Step.title}</CardTitle>
            </div>
            <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
          <CardDescription>
            Step {step + 1} of {STEPS.length}
          </CardDescription>
          <div className="w-full h-1.5 bg-muted rounded-full mt-2">
            <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {step === 0 && (
            <>
              <div>
                <label htmlFor="ob-shop" className="text-sm font-medium">Shop/Business Name</label>
                <Input id="ob-shop" value={profile.shop_name} onChange={e => setProfile(p => ({ ...p, shop_name: e.target.value }))} placeholder="My Shop" />
              </div>
              <div>
                <label htmlFor="ob-name" className="text-sm font-medium">Your Name</label>
                <Input id="ob-name" value={profile.owner_name} onChange={e => setProfile(p => ({ ...p, owner_name: e.target.value }))} placeholder="e.g., Ramesh Kumar" />
              </div>
              <div>
                <label htmlFor="ob-phone" className="text-sm font-medium">Phone Number</label>
                <Input id="ob-phone" value={profile.phone} onChange={e => setProfile(p => ({ ...p, phone: e.target.value }))} placeholder="Optional phone number" />
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <p className="text-sm text-muted-foreground">Add your first inventory item to get started.</p>
              <div>
                <label htmlFor="ob-item" className="text-sm font-medium">Item Name</label>
                <Input id="ob-item" value={item.item_name} onChange={e => setItem(p => ({ ...p, item_name: e.target.value }))} placeholder="e.g., Notebook" />
              </div>
              <div>
                <label htmlFor="ob-qty" className="text-sm font-medium">Quantity</label>
                <Input id="ob-qty" type="number" value={item.quantity || ''} onChange={e => setItem(p => ({ ...p, quantity: Number(e.target.value) }))} placeholder="100" />
              </div>
              <div>
                <label htmlFor="ob-price" className="text-sm font-medium">Selling Price (₹)</label>
                <Input id="ob-price" type="number" value={item.selling_price || ''} onChange={e => setItem(p => ({ ...p, selling_price: Number(e.target.value) }))} placeholder="50" />
              </div>
            </>
          )}
          {step === 2 && (
            <div className="text-center py-6">
              <CheckCircle className="h-12 w-12 text-primary mx-auto mb-4" />
              <p className="text-lg font-bold">Welcome to Chitragupta!</p>
              <p className="text-sm text-muted-foreground">You&apos;re ready to start billing. Create your first invoice from the dashboard.</p>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="ghost" onClick={() => setOpen(false)}>Skip</Button>
            <Button onClick={handleNext} disabled={step === 0 && !profile.shop_name}>
              {step < STEPS.length - 1 ? 'Continue' : 'Get Started'}
              <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
