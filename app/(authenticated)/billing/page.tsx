'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { computeInvoiceTotals, lineTotalPaise, resolveSupplyType, toPaise, type SupplyType, type TaxLine } from '@/lib/gst'
import { batchesForOption, buildStockOptions, pickFefoBatch, todayIso, type StockBatchRow, type StockItemRow, type StockOption, type StockVariantRow } from '@/lib/stock'
import { useSubscription } from '@/lib/subscription-context'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/ui/page-header'
import Stepper from '@/components/shared/stepper'
import { CustomerCard } from './billing-controls'
import { MobileItemsCard, DesktopItemsTable } from './billing-items'
import { BillingReview } from './billing-review'
import { BillingSummary } from './billing-summary'
import { SubscriptionStatusBanners } from '@/components/shared/subscription-banners'
import { BILLING_STEPS, type BillingItem, type BillingMode, type Party } from './billing-common'

// total_price is the tax-inclusive line amount, derived in paise so it agrees
// with computeInvoiceTotals to the paisa. lib/stock.test.ts asserts the two
// re-add exactly.
function applyLineTotals(line: BillingItem, mode: BillingMode) {
  const gst = mode === 'GST Bill' ? Number(line.gst_rate) : 0
  line.total_price = lineTotalPaise(Number(line.quantity), String(line.unit_price), gst) / 100
}

/** "LOT-22 · exp 30 Nov 2026" — what the lot picker and the invoice show. */
export function batchLabel(batch: StockBatchRow): string {
  return batch.expiry_date
    ? `${batch.batch_no} · exp ${new Date(batch.expiry_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`
    : batch.batch_no
}

export default function BillingPage() {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [selectedParty, setSelectedParty] = useState<Party | null>(null)
  const [parties, setParties] = useState<Party[]>([])
  const [mode, setMode] = useState<BillingMode>('Bill')
  const [customerGstin, setCustomerGstin] = useState('')
  const [customerType, setCustomerType] = useState<'B2B' | 'B2C'>('B2C')
  const [items, setItems] = useState<BillingItem[]>(() => [{
    id: crypto.randomUUID(),
    item_name: '',
    hsn_code: '',
    unit: 'pcs',
    quantity: 1,
    unit_price: '',
    gst_rate: 0,
    total_price: 0,
    stock_id: '',
    variant_id: '',
    variant_label: '',
    batch_id: '',
    batch_label: '',
  }])
  const [availableStock, setAvailableStock] = useState<StockOption[]>([])
  const [batches, setBatches] = useState<StockBatchRow[]>([])
  const [loading, setLoading] = useState(false)
  const [stockLoading, setStockLoading] = useState(true)
  // Needed to decide place of supply. Until it is known we assume intra-state,
  // which matches a B2C sale and never silently applies IGST.
  const [sellerGstin, setSellerGstin] = useState('')
  const { subscription, loading: subscriptionLoading } = useSubscription()

  useEffect(() => {
    async function fetchParties() {
      try {
        const { parties } = await api.get<{ parties: Party[] }>('/parties?type=customer')
        setParties(parties || [])
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') {
          console.error('Failed to fetch parties:', error)
        }
      }
    }
    fetchParties()
  }, [])

  // The seller's GSTIN decides whether a sale is intra-state (CGST + SGST) or
  // inter-state (IGST). It lives on the workspace's GST config, not on a
  // merchant_profile row that no longer exists (KAN-125).
  useEffect(() => {
    async function fetchSellerGstin() {
      try {
        const { profile } = await api.get<{ profile: { gstin?: string | null } }>('/profile')
        if (profile?.gstin) setSellerGstin(profile.gstin)
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') {
          console.error('Failed to fetch seller GSTIN:', error)
        }
      }
    }
    fetchSellerGstin()
  }, [])

  // An item with variants contributes only its variants; an item without them
  // contributes itself. Both lists come from the same call as before, so the
  // picker is unchanged for a merchant who never created a variant.
  useEffect(() => {
    async function fetchStock() {
      try {
        // One call for the items, their variants and their lots — asking per
        // item would be a round trip per row.
        const { stock, variants, batches: batchRows } = await api.get<{
          stock: StockItemRow[]
          variants: StockVariantRow[]
          batches: StockBatchRow[]
        }>('/stock?include=variants,batches')
        setAvailableStock(buildStockOptions(stock || [], variants || []))
        setBatches(batchRows || [])
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') {
          console.error('Failed to fetch stock:', error)
        }
      } finally {
        setStockLoading(false)
      }
    }
    fetchStock()
  }, [])

  // An empty line, and the line the Estimation reset goes back to. Kept in one
  // place so a new field cannot be forgotten on one of the two paths.
  const emptyItem = useCallback((): BillingItem => ({
    id: crypto.randomUUID(),
    item_name: '',
    hsn_code: '',
    unit: 'pcs',
    quantity: 1,
    unit_price: '',
    gst_rate: 0,
    total_price: 0,
    stock_id: '',
    variant_id: '',
    variant_label: '',
    batch_id: '',
    batch_label: '',
  }), [])

  // FEFO is a suggestion on the line, applied on item select and on every
  // quantity change. A merchant can always override the lot per line.
  const applyBatch = useCallback((line: BillingItem, option: StockOption) => {
    const pick = pickFefoBatch(batchesForOption(batches, option), {
      today: todayIso(),
      quantity: Number(line.quantity),
    })
    line.batch_id = pick?.id || ''
    line.batch_label = pick ? batchLabel(pick) : ''
  }, [batches])

  const addItem = useCallback(() => {
    setItems(prev => [...prev, emptyItem()])
  }, [emptyItem])

  const removeItem = useCallback((index: number) => {
    setItems(prev => prev.filter((_, i) => i !== index))
  }, [])

  // Selecting an item (or a variant of it) sets the frozen variant identity,
  // the batch, and the price. variant_label / batch_label are written to the
  // sales_items row so the invoice keeps printing "Blue / L" and "LOT-22"
  // even after the variant is renamed or the lot is deleted.
  const selectItem = useCallback((index: number, option: StockOption) => {
    setItems(prev => {
      const newItems = [...prev]
      const line = newItems[index]
      line.stock_id = option.stock_id
      line.item_name = option.item_name
      // HSN/unit come from the stock row; the merchant can still override the
      // HSN per line (new item, corrected code) — the API freezes what is sent.
      if (option.hsn_code) line.hsn_code = option.hsn_code
      line.unit = option.unit || line.unit || 'pcs'
      line.variant_id = option.variant_id || ''
      line.variant_label = option.variant_label || ''
      line.batch_id = ''
      line.batch_label = ''
      line.unit_price = option.selling_price.toString()
      applyLineTotals(line, mode)
      applyBatch(line, option)
      return newItems
    })
  }, [mode, applyBatch])

  // Manual lot override. FEFO is the suggestion; the merchant always wins,
  // because a customer who specifically asked for another lot gets that lot.
  const selectBatch = useCallback((index: number, batch: StockBatchRow | null) => {
    setItems(prev => {
      const newItems = [...prev]
      const line = newItems[index]
      line.batch_id = batch?.id || ''
      line.batch_label = batch ? batchLabel(batch) : ''
      return newItems
    })
  }, [])

  // Re-run FEFO when the quantity changes: the earliest-expiry batch that
  // covered 2 units may not cover 8.
  const updateItem = useCallback((index: number, field: string, value: string | number) => {
    setItems(prev => {
      const newItems = [...prev]
      const line = newItems[index]
      line[field] = value
      applyLineTotals(line, mode)
      if (field === 'quantity') {
        const option = availableStock.find(o => o.key === (line.variant_id || line.stock_id))
        if (option) applyBatch(line, option)
      }
      return newItems
    })
  }, [availableStock, applyBatch, mode])

  // Single source of truth for the money. lib/gst.test.ts covers mixed slabs,
  // inter-state IGST, exempt lines and round-off. Never hand-roll this again.
  const taxLines: TaxLine[] = items.map((it) => ({
    description: it.variant_label ? `${it.item_name} — ${it.variant_label}` : String(it.item_name),
    quantity: it.quantity,
    unitPricePaise: toPaise(it.unit_price),
    gstRate: mode === 'GST Bill' ? it.gst_rate : 0,
    hsn: String(it.hsn_code || ''),
  }))
  const supplyType: SupplyType = resolveSupplyType(sellerGstin, mode === 'GST Bill' ? customerGstin : null)
  const totals = computeInvoiceTotals(taxLines, supplyType)

  const subTotal = totals.taxablePaise / 100
  const totalTax = totals.totalTaxPaise / 100
  const isIntraState = supplyType === 'intra'
  const grandTotal = totals.grandTotalPaise / 100
  const sumSlab = (pick: (s: (typeof totals.slabs)[number]) => number) => totals.slabs.reduce((a, s) => a + pick(s), 0) / 100
  const sgstAmount = sumSlab((s) => s.sgstPaise)
  const cgstAmount = sumSlab((s) => s.cgstPaise)
  const igstAmount = sumSlab((s) => s.igstPaise)

  const canProceed = () => {
    if (step === 0) return !!selectedParty || mode === 'Estimation'
    if (step === 1) return items.some(i => i.item_name && i.quantity > 0)
    return true
  }

  async function onSubmit() {
    if (!subscription?.can_access) {
      toast.error(subscription?.error || 'Subscription not active. Please pay to continue.')
      return
    }

    if (items.length === 0) {
      toast.error('Please add at least one item')
      return
    }

    const invalidItems = items.filter(item => !item.item_name || item.quantity <= 0)
    if (invalidItems.length > 0) {
      toast.error('Please fill in all item details')
      return
    }

    setLoading(true)

    try {
      // An estimation is a quote, not a sale: it is not written to the ledger.
      if (mode === 'Estimation') {
        toast.success('Estimate ready — nothing was recorded.')
        setItems([emptyItem()])
        setSelectedParty(null)
        setCustomerGstin('')
        setCustomerType('B2C')
        setStep(0)
        return
      }

      const { invoice } = await api.post<{ invoice: { invoice_number: string } }>('/invoices', {
        customer_name: selectedParty?.name || 'Walk-in Customer',
        // The id the customer was picked by. The name is what the bill prints;
        // the id is what tells two customers of the same name apart (KAN-171).
        customer_id: selectedParty?.id || null,
        customer_phone: selectedParty?.phone || null,
        customer_gstin: mode === 'GST Bill' ? customerGstin || null : null,
        mode,
        items: items.map((i) => ({
          item_name: i.item_name,
          quantity: Number(i.quantity),
          unit_price: Number(i.unit_price) || 0,
          gst_rate: mode === 'GST Bill' ? Number(i.gst_rate) || 0 : 0,
          total_price: Number(i.total_price) || 0,
          hsn_code: i.hsn_code || null,
          unit: i.unit || null,
          // The stock item the line was picked from — the bill moves the
          // shelf with it (KAN-130).
          stock_id: i.stock_id || null,
          variant_id: i.variant_id || null,
          variant_label: i.variant_label || null,
          batch_id: i.batch_id || null,
          batch_label: i.batch_label || null,
        })),
        subtotal: subTotal,
        tax_amount: totalTax,
        sgst_amount: sgstAmount,
        cgst_amount: cgstAmount,
        igst_amount: igstAmount,
        // Rupee-rounded payable, matching what the summary panel shows.
        grand_total: totals.grandTotalPaise / 100,
        place_of_supply: isIntraState ? 'intra-state' : 'inter-state',
      })

      toast.success(`${mode} ${invoice.invoice_number} created`)
      router.push('/dashboard')
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'An unexpected error occurred'
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  if (subscriptionLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  const isSuspended = !subscription?.can_access

  const customerCardProps = {
    parties,
    selectedParty,
    onSelectParty: setSelectedParty,
    mode,
    customerGstin,
    onGstinChange: setCustomerGstin,
    customerType,
    onTypeChange: setCustomerType,
  }

  return (
    <div className="space-y-3 max-w-6xl mx-auto">
      <SubscriptionStatusBanners
        status={subscription?.status}
        error={subscription?.error}
        warning={subscription?.warning}
        suspended={isSuspended}
      />

      <PageHeader
        title="New Invoice"
        description="Create an estimation, bill, or GST invoice."
        actions={
          <div className="flex bg-muted/50 p-1 rounded-lg w-fit border border-border/30">
            {(['Estimation', 'Bill', 'GST Bill'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn(
                  'px-4 py-2 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all',
                  mode === m
                    ? 'bg-primary/10 text-primary border border-primary/20'
                    : 'text-muted-foreground hover:text-foreground hover:bg-background/50'
                )}
              >
                {m === 'GST Bill' ? 'GST Invoice' : m}
              </button>
            ))}
          </div>
        }
      />

      <Stepper steps={BILLING_STEPS} current={step} />

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="md:hidden lg:col-span-2 space-y-3">
          {step === 0 && (
            <CustomerCard {...customerCardProps} size="lg" />
          )}

          {step === 1 && (
            <MobileItemsCard
              mode={mode}
              items={items}
              availableStock={availableStock}
              batches={batches}
              stockLoading={stockLoading}
              onAddItem={addItem}
              onRemoveItem={removeItem}
              onUpdateItem={updateItem}
              onSelectItem={selectItem}
              onSelectBatch={selectBatch}
            />
          )}

          {step === 2 && (
            <BillingReview
              mode={mode}
              items={items}
              selectedParty={selectedParty}
              customerGstin={customerGstin}
              subTotal={subTotal}
              sgstAmount={sgstAmount}
              cgstAmount={cgstAmount}
              igstAmount={igstAmount}
              grandTotal={grandTotal}
            />
          )}
        </div>

        <DesktopItemsTable
          mode={mode}
          items={items}
          availableStock={availableStock}
          batches={batches}
          stockLoading={stockLoading}
          onAddItem={addItem}
          onRemoveItem={removeItem}
          onUpdateItem={updateItem}
          onSelectItem={selectItem}
          onSelectBatch={selectBatch}
        />

        <div className="space-y-4">
          <CustomerCard {...customerCardProps} className="hidden md:block" size="sm" />

          <BillingSummary
            mode={mode}
            subTotal={subTotal}
            slabs={totals.slabs}
            isInterState={!isIntraState}
            totalTax={totalTax}
            roundOff={totals.roundOffPaise / 100}
            grandTotal={grandTotal}
            step={step}
            steps={BILLING_STEPS}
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