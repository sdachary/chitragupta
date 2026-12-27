'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/api-client'
import { calculateTDS } from '@/lib/gst'
import { useSubscription } from '@/lib/subscription-context'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/ui/page-header'
import Stepper from '@/components/shared/stepper'
import { SupplierCard } from './purchase-supplier'
import { PurchaseItemsCard, PurchaseItemsTable } from './purchase-items'
import { PurchaseReview } from './purchase-review'
import { PurchaseSummary } from './purchase-summary'
import { SubscriptionStatusBanners } from '@/components/shared/subscription-banners'
import {
  PURCHASE_STEPS,
  type PurchaseItem,
  type Party,
  type TdsResult,
} from './purchase-common'

export default function PurchasePage() {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [selectedParty, setSelectedParty] = useState<Party | null>(null)
  const [parties, setParties] = useState<Party[]>([])
  const [supplierGstin, setSupplierGstin] = useState('')
  const [supplierPan, setSupplierPan] = useState('')
  const [tdsSection, setTdsSection] = useState('')
  const [tdsDeducted, setTdsDeducted] = useState(false)
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState<PurchaseItem[]>([{
    id: crypto.randomUUID(),
    item_name: '',
    quantity: 1,
    purchase_price: '',
    hsn_code: '',
    gst_rate: 0,
  }])
  const [loading, setLoading] = useState(false)
  const { subscription, loading: subscriptionLoading } = useSubscription()

  useEffect(() => {
    async function fetchParties() {
      try {
        const { parties } = await api.get<{ parties: Party[] }>('/parties?type=supplier')
        setParties(parties || [])
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch parties:', error)
      }
    }
    fetchParties()
  }, [])

  const onSelectParty = useCallback((p: Party) => {
    setSelectedParty(p)
    setSupplierGstin(p.gstin || '')
    setSupplierPan(p.pan || '')
  }, [])

  const addItem = useCallback(() => {
    setItems(prev => [...prev, {
      id: crypto.randomUUID(),
      item_name: '',
      quantity: 1,
      purchase_price: '',
      hsn_code: '',
      gst_rate: 0,
    }])
  }, [])

  const removeItem = useCallback((index: number) => {
    setItems(prev => prev.filter((_, i) => i !== index))
  }, [])

  const updateItem = useCallback((index: number, field: string, value: string | number) => {
    setItems(prev => {
      const newItems = [...prev]
      newItems[index][field] = value
      return newItems
    })
  }, [])

  const totalAmount = items.reduce((acc, curr) => acc + (curr.quantity * parseFloat(curr.purchase_price as string || '0')), 0)

  const tdsResult: TdsResult | null = tdsSection && tdsDeducted
    ? calculateTDS(totalAmount, tdsSection)
    : null

  const netPayable = tdsResult ? totalAmount - tdsResult.amount : totalAmount

  async function onSubmit() {
    if (!subscription?.can_access) {
      toast.error(subscription?.error || 'Subscription not active. Please pay to continue.')
      return
    }

    if (!selectedParty) {
      toast.error('Please select a supplier')
      return
    }

    const invalidItems = items.filter(item => !item.item_name || item.quantity <= 0)
    if (invalidItems.length > 0) {
      toast.error('Please fill in all item details')
      return
    }

    setLoading(true)

    try {
      // The live ledger records one transaction per purchase (the old
      // /purchases endpoint and the purchase_transactions table are gone with
      // the legacy API). The line items go into the description so the record
      // still says what was bought.
      const itemSummary = items
        .map((i) => `${i.item_name} ×${i.quantity} @ ₹${i.purchase_price}`)
        .join(', ')
      const tdsNote = tdsDeducted && tdsSection ? ` | TDS ${tdsSection}` : ''
      const note = notes ? ` | ${notes}` : ''

      await api.post('/transactions', {
        type: 'expense',
        amount: netPayable,
        description: `Purchase from ${selectedParty.name}: ${itemSummary}${tdsNote}${note}`.slice(0, 500),
        customer_name: selectedParty.name,
        hsn_sac_code: items[0]?.hsn_code || undefined,
        gst_rate: items[0]?.gst_rate || undefined,
        // The lines, so the purchase can increment the shelf (KAN-130). A line
        // whose name matches exactly one stock item moves it; an ambiguous or
        // unknown name moves nothing.
        items: items.map((i) => ({
          item_name: i.item_name,
          quantity: Number(i.quantity),
          purchase_price: parseFloat(i.purchase_price as string || '0') || 0,
        })),
      })

      const msg = tdsDeducted
        ? `Purchase recorded. TDS ₹${tdsResult?.amount ?? 0} deducted under ${tdsSection}.`
        : 'Purchase recorded successfully'

      toast.success(msg)
      router.push('/dashboard/stock')
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'An unexpected error occurred'
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  const canProceed = () => {
    if (step === 0) return !!selectedParty
    if (step === 1) return items.some(i => i.item_name && i.quantity > 0)
    return true
  }

  if (subscriptionLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  const isSuspended = subscription && !subscription.can_access

  const supplierCardProps = {
    parties,
    selectedParty,
    onSelectParty,
    supplierGstin,
    onSupplierGstinChange: setSupplierGstin,
    supplierPan,
    onSupplierPanChange: setSupplierPan,
    tdsSection,
    onTdsSectionChange: setTdsSection,
    tdsDeducted,
    onTdsDeductedChange: setTdsDeducted,
    notes,
    onNotesChange: setNotes,
  }

  return (
    <div className="space-y-3 max-w-6xl mx-auto">
      <SubscriptionStatusBanners
        status={subscription?.status}
        error={subscription?.error}
        warning={subscription?.warning}
        suspended={!!isSuspended}
      />

      <PageHeader
        title="Inventory Inflow"
        description="Record a purchase from a supplier with TDS and line items."
      />

      <Stepper steps={PURCHASE_STEPS} current={step} />

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-3">
          <div className="md:hidden">
            {step === 0 && (
              <SupplierCard {...supplierCardProps} size="lg" idPrefix="purchase-tds" />
            )}

            {step === 1 && (
              <PurchaseItemsCard
                items={items}
                onAddItem={addItem}
                onRemoveItem={removeItem}
                onUpdateItem={updateItem}
              />
            )}

            {step === 2 && (
              <PurchaseReview
                items={items}
                selectedParty={selectedParty}
                supplierGstin={supplierGstin}
                supplierPan={supplierPan}
                tdsResult={tdsResult}
              />
            )}
          </div>

          <PurchaseItemsTable
            items={items}
            onAddItem={addItem}
            onRemoveItem={removeItem}
            onUpdateItem={updateItem}
          />
        </div>

        <div className="space-y-3">
          <SupplierCard {...supplierCardProps} className="hidden md:block" size="sm" idPrefix="purchase-tds-mobile" />

          <PurchaseSummary
            totalAmount={totalAmount}
            tdsResult={tdsResult}
            netPayable={netPayable}
            step={step}
            steps={PURCHASE_STEPS}
            canProceed={canProceed()}
            loading={loading}
            onSubmit={onSubmit}
            onStepChange={setStep}
          />
        </div>
      </div>
    </div>
  )
}