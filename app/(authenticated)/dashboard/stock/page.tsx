'use client'

import { useEffect, useState, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { isLowStock, lowStockCount as countLowStock } from '@/lib/low-stock'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Card } from '@/components/ui/card'
import { ResponsiveTable } from '@/components/ui/responsive-table'
import {
  Search, Package, AlertTriangle, BadgeCheck,
  Plus, Pencil, Trash2, Loader2, Scan, Layers, CalendarClock
} from 'lucide-react'
import { isExpired, todayIso, type StockVariantRow } from '@/lib/stock'
import { BarcodeScanner } from '@/components/barcode-scanner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import type { Column } from '@/components/ui/responsive-table'
import { StatCard } from '@/components/ui/stat-card'
import { PageHeader } from '@/components/ui/page-header'

interface StockItem {
  id: string
  item_name: string
  category: string | null
  quantity: number
  unit: string
  hsn_code: string | null
  last_purchase_price: number
  selling_price: number
  min_stock_level: number
}

interface StockBatchRow {
  id: string
  stock_id: string
  variant_id: string | null
  batch_no: string
  quantity: number
  expiry_date: string | null
  purchase_price: number | null
}

const units = ['pcs', 'kg', 'g', 'l', 'ml', 'm', 'box', 'pack', 'dozen', 'bottle']

/** Read a yyyy-mm-dd date straight from <input type="date">, no timezone maths. */
const isoDate = (v: string) => (v ? v : null)

/**
 * Lot manager for one stock item or one of its variants. Optional by
 * construction: no stock_batches rows means the item resolves through the plain
 * pre-batches path, and nothing else in the app changes.
 */
function BatchManager({
  stockItem,
  variant,
  onChanged,
}: {
  stockItem: StockItem
  variant?: StockVariantRow
  onChanged: () => void
}) {
  const supabase = useMemo(() => createClient(), [])
  const [open, setOpen] = useState(false)
  const [batches, setBatches] = useState<StockBatchRow[]>([])
  const [batchNo, setBatchNo] = useState('')
  const [quantity, setQuantity] = useState('')
  const [expiry, setExpiry] = useState('')
  const [cost, setCost] = useState('')
  const [busy, setBusy] = useState(false)
  const scope = variant ? `variant ${variant.variant_name}` : 'the item itself'

  const load = useCallback(async () => {
    let query = supabase.from('stock_batches').select('*').eq('stock_id', stockItem.id)
    if (variant) query = query.eq('variant_id', variant.id)
    else query = query.is('variant_id', null)
    const { data, error } = await query.order('expiry_date', { nullsFirst: false })
    // Table missing = migration not applied yet. Say nothing, show no lots.
    setBatches(error ? [] : ((data || []) as StockBatchRow[]))
  }, [supabase, stockItem.id, variant])

  const addBatch = async () => {
    if (!batchNo.trim()) {
      toast.error('Batch / lot number is required')
      return
    }
    setBusy(true)
    try {
      const { error } = await supabase.from('stock_batches').insert({
        stock_id: stockItem.id,
        variant_id: variant?.id ?? null,
        batch_no: batchNo.trim(),
        quantity: parseFloat(quantity) || 0,
        // A missing expiry stays NULL. Never invent one.
        expiry_date: isoDate(expiry),
        purchase_price: cost ? parseFloat(cost) : null,
      })
      if (error) throw error
      setBatchNo('')
      setQuantity('')
      setExpiry('')
      setCost('')
      await load()
      onChanged()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to add batch')
    } finally {
      setBusy(false)
    }
  }

  const deleteBatch = async (batch: StockBatchRow) => {
    setBusy(true)
    try {
      const { error } = await supabase.from('stock_batches').delete().eq('id', batch.id)
      if (error) throw error
      await load()
      onChanged()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove batch')
    } finally {
      setBusy(false)
    }
  }

  const today = todayIso()
  const sorted = [...batches].sort((a, b) => {
    const ax = a.expiry_date ?? '9999-12-31'
    const bx = b.expiry_date ?? '9999-12-31'
    return ax < bx ? -1 : ax > bx ? 1 : 0
  })

  return (
    <>
      <button
        onClick={() => { setOpen(true); load() }}
        title={`Manage lots for ${scope}`}
        className="h-7 w-7 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-all flex items-center justify-center"
      >
        <CalendarClock className="h-3 w-3" />
      </button>
      <Dialog open={open} onOpenChange={(o) => { if (!o) setOpen(false) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Lots — {stockItem.item_name}{variant ? ` (${variant.variant_name})` : ''}</DialogTitle>
            <DialogDescription>
              Batch numbers and expiry dates. Lots sell first-expiry-first-out, and you can override the lot per invoice line.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2 max-h-64 overflow-y-auto">
            {sorted.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No lots. This item sells from its own quantity, the way it always has.
              </p>
            ) : (
              sorted.map(b => (
                <div key={b.id} className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-foreground truncate">{b.batch_no}</p>
                    <p className="text-[10px] text-muted-foreground tabular-nums">
                      {Number(b.quantity).toFixed(2)} {stockItem.unit}
                      {b.expiry_date && ` · exp ${b.expiry_date}`}
                      {b.purchase_price !== null && ` · cost ₹${Number(b.purchase_price).toFixed(2)}`}
                    </p>
                  </div>
                  {isExpired(b, today) && (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-red-500">Expired</span>
                  )}
                  <button
                    onClick={() => deleteBatch(b)}
                    disabled={busy}
                    className="h-7 w-7 rounded-md text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-all flex items-center justify-center"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
            <div className="space-y-1">
              <label htmlFor="bt-no" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Batch No *</label>
              <Input
                id="bt-no"
                value={batchNo}
                onChange={(e) => setBatchNo(e.target.value)}
                placeholder="e.g. LOT-2026-04"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="bt-qty" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Quantity</label>
              <Input
                id="bt-qty"
                type="number"
                min="0"
                step="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="bt-exp" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Expiry</label>
              <Input
                id="bt-exp"
                type="date"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="bt-cost" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Purchase Price (₹)</label>
              <Input
                id="bt-cost"
                type="number"
                min="0"
                step="0.01"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                placeholder="0.00"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} className="h-9 text-xs font-bold">Done</Button>
            <Button onClick={addBatch} disabled={busy} className="h-9 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs">
              {busy ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : <Plus className="h-3 w-3 mr-2" />}
              Add Lot
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * Variant manager for one stock item. Optional by construction: a merchant who
 * never opens this dialog has no stock_variants rows and the item keeps
 * resolving through the plain pre-variants path.
 */
function VariantManager({ item, onChanged }: { item: StockItem; onChanged: () => void }) {
  const supabase = useMemo(() => createClient(), [])
  const [open, setOpen] = useState(false)
  const [variants, setVariants] = useState<StockVariantRow[]>([])
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState('')
  const [price, setPrice] = useState('')
  const [minLevel, setMinLevel] = useState('0')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('stock_variants')
      .select('*')
      .eq('stock_id', item.id)
      .order('variant_name')
    // Table missing = migration not applied yet. Say so, do not crash the page.
    setVariants(error ? [] : ((data || []) as StockVariantRow[]))
  }, [supabase, item.id])

  // Load on open rather than in an effect: the dialog is the only thing that
  // needs this data, and this avoids a setState-in-effect render cycle.
  const openManager = () => {
    setOpen(true)
    load()
  }

  const addVariant = async () => {
    if (!name.trim()) {
      toast.error('Variant name is required')
      return
    }
    setBusy(true)
    try {
      // selling_price is exact decimal rupees, not paise, to match
      // stock.selling_price. Never round-trip it through a float.
      const { error } = await supabase.from('stock_variants').insert({
        stock_id: item.id,
        variant_name: name.trim(),
        quantity: parseFloat(quantity) || 0,
        selling_price: parseFloat(price) || 0,
        min_stock_level: parseFloat(minLevel) || 0,
      })
      if (error) throw error
      setName('')
      setQuantity('')
      // The variant starts at the parent item's price, which is the common case and
// saves retyping it. Exact decimal string, never a float.
      setPrice(item.selling_price.toFixed(2))
      setMinLevel('0')
      await load()
      onChanged()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to add variant')
    } finally {
      setBusy(false)
    }
  }

  const deleteVariant = async (variant: StockVariantRow) => {
    setBusy(true)
    try {
      const { error } = await supabase.from('stock_variants').delete().eq('id', variant.id)
      if (error) throw error
      await load()
      onChanged()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove variant')
    } finally {
      setBusy(false)
    }
  }

  const variantTotal = variants.reduce((s, v) => s + Number(v.quantity), 0)

  return (
    <>
      <button
        onClick={openManager}
        title="Manage variants"
        className="h-8 w-8 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-all flex items-center justify-center"
      >
        <Layers className="h-3.5 w-3.5" />
      </button>
      <Dialog open={open} onOpenChange={(o) => { if (!o) setOpen(false) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Variants — {item.item_name}</DialogTitle>
            <DialogDescription>
              Size, colour or pack size. Each variant keeps its own price, stock and lots.
            </DialogDescription>
          </DialogHeader>

          {/* Lots can sit on the item itself (for a variant-less item) as well as
              on each variant, so the entry point has to be reachable in both cases. */}
          <div className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2">
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-foreground">Lots on the item itself</p>
              <p className="text-[10px] text-muted-foreground">
                Used when no variant is picked on the invoice.
              </p>
            </div>
            <BatchManager stockItem={item} onChanged={onChanged} />
          </div>

          <div className="space-y-3 py-2 max-h-64 overflow-y-auto">
            {variants.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No variants. This item sells as a single line — the way it always has.
              </p>
            ) : (
              variants.map(v => (
                <div key={v.id} className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-foreground truncate">{v.variant_name}</p>
                    <p className="text-[10px] text-muted-foreground tabular-nums">
                      {Number(v.quantity).toFixed(2)} {item.unit} · ₹{Number(v.selling_price).toFixed(2)}
                    </p>
                  </div>
                  <BatchManager stockItem={item} variant={v} onChanged={onChanged} />
                  <button
                    onClick={() => deleteVariant(v)}
                    disabled={busy}
                    className="h-7 w-7 rounded-md text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-all flex items-center justify-center"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>

          {variants.length > 0 && (
            <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider tabular-nums">
              Total across variants: {variantTotal.toFixed(2)} {item.unit}
            </p>
          )}

          <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
            <div className="col-span-2 space-y-1">
              <label htmlFor="var-name" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Variant</label>
              <Input
                id="var-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Blue / L"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="var-qty" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Quantity</label>
              <Input
                id="var-qty"
                type="number"
                min="0"
                step="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="var-price" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Selling Price (₹)</label>
              <Input
                id="var-price"
                type="number"
                min="0"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="0.00"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="var-min" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Min Stock Level</label>
              <Input
                id="var-min"
                type="number"
                min="0"
                step="0.01"
                value={minLevel}
                onChange={(e) => setMinLevel(e.target.value)}
                placeholder="0"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} className="h-9 text-xs font-bold">Done</Button>
            <Button onClick={addVariant} disabled={busy} className="h-9 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs">
              {busy ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : <Plus className="h-3 w-3 mr-2" />}
              Add Variant
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function DeleteStockButton({ item }: { item: StockItem }) {
  const supabase = useMemo(() => createClient(), [])
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const handleDelete = async () => {
    setDeleting(true)
    try {
      const { error } = await supabase.from('stock').delete().eq('id', item.id)
      if (error) throw error
      toast.success(`${item.item_name} deleted`)
      setOpen(false)
      window.location.reload()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="h-8 w-8 rounded-lg text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-all flex items-center justify-center"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
      <Dialog open={open} onOpenChange={(o) => { if (!o) setOpen(false) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Stock Item</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete <strong>{item.item_name}</strong>? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} className="h-9 text-xs font-bold">Cancel</Button>
            <Button onClick={handleDelete} disabled={deleting} variant="destructive" className="h-9 rounded-lg font-bold text-xs">
              {deleting ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : <Trash2 className="h-3 w-3 mr-2" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export default function StockPage() {
  const [stock, setStock] = useState<StockItem[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editItem, setEditItem] = useState<StockItem | null>(null)
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const supabase = useMemo(() => createClient(), [])

  const [form, setForm] = useState({
    item_name: '',
    category: '',
    unit: 'pcs',
    hsn_code: '',
    quantity: '',
    min_stock_level: '0',
    last_purchase_price: '0',
    selling_price: '0'
  })

  const refreshStock = useCallback(async () => {
    const { data } = await supabase
      .from('stock')
      .select('*')
      .order('item_name')
    setStock(data || [])
  }, [supabase])

  useEffect(() => {
    async function fetchStock() {
      try {
        await refreshStock()
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch stock:', error)
      } finally {
        setLoading(false)
      }
    }
    fetchStock()
  }, [refreshStock])

  const resetForm = () => {
    setForm({ item_name: '', category: '', unit: 'pcs', hsn_code: '', quantity: '', min_stock_level: '0', last_purchase_price: '0', selling_price: '0' })
    setEditItem(null)
    setShowForm(false)
  }

  const openCreateForm = () => {
    resetForm()
    setShowForm(true)
  }

  const openEditForm = (item: StockItem) => {
    setForm({
      item_name: item.item_name,
      category: item.category || '',
      unit: item.unit,
      hsn_code: item.hsn_code || '',
      quantity: item.quantity.toString(),
      min_stock_level: item.min_stock_level.toString(),
      last_purchase_price: item.last_purchase_price.toString(),
      selling_price: item.selling_price.toString()
    })
    setEditItem(item)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.item_name.trim()) {
      toast.error('Item name is required')
      return
    }
    const quantity = parseFloat(form.quantity) || 0
    if (quantity < 0) {
      toast.error('Quantity cannot be negative')
      return
    }
    setSaving(true)
    try {
      const payload = {
        item_name: form.item_name.trim(),
        category: form.category || null,
        unit: form.unit,
        // HSN is what the GST portal files the item under. Optional here —
        // e-invoice names the item if it is missing — but without it the
        // merchant types it on every bill instead of once.
        hsn_code: form.hsn_code.trim() || null,
        quantity,
        min_stock_level: parseFloat(form.min_stock_level) || 0,
        last_purchase_price: parseFloat(form.last_purchase_price) || 0,
        selling_price: parseFloat(form.selling_price) || 0
      }

      if (editItem) {
        const { error } = await supabase.from('stock').update(payload).eq('id', editItem.id)
        if (error) throw error
        toast.success(`${form.item_name} updated`)
      } else {
        const { error } = await supabase.from('stock').insert(payload)
        if (error) throw error
        toast.success(`${form.item_name} added to stock`)
      }

      resetForm()
      await refreshStock()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save item')
    } finally {
      setSaving(false)
    }
  }

  const columns: Column<StockItem>[] = [
    {
      key: 'item',
      label: 'Inventory Item',
      render: (item) => (
        <div className="flex flex-col">
          <span className="text-xs font-bold text-foreground">{item.item_name}</span>
          <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-tighter">SKU-{item.id.slice(0, 6).toUpperCase()}</span>
        </div>
      )
    },
    {
      key: 'category',
      label: 'Classification',
      render: (item) => (
        <Badge variant="outline" className="rounded-md bg-muted text-muted-foreground border-none font-bold text-[10px] uppercase tracking-tighter">
          {item.category || 'Standard'}
        </Badge>
      ),
      hideOnMobile: true
    },
    {
      key: 'quantity',
      label: 'Available',
      className: 'text-right',
      render: (item) => (
        <div className="flex flex-col items-end">
          <span className="text-xs font-bold text-foreground tabular-nums">{item.quantity} {item.unit}</span>
          <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-tighter">Min: {item.min_stock_level}</span>
        </div>
      )
    },
    {
      key: 'price',
      label: 'Unit Price',
      className: 'text-right',
      render: (item) => (
        <div className="flex flex-col items-end">
          <span className="text-xs font-bold text-primary font-mono tabular-nums">₹{item.selling_price.toFixed(2)}</span>
          <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-tighter tabular-nums">Cost: ₹{item.last_purchase_price.toFixed(2)}</span>
        </div>
      )
    },
    {
      key: 'status',
      label: 'Alerts',
      className: 'text-center',
      render: (item) => (
        isLowStock(item) ? (
          <div className="flex items-center justify-center gap-1 text-amber-600">
            <AlertTriangle className="h-3 w-3" />
            <span className="text-[10px] font-bold uppercase tracking-widest">Low Stock</span>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-1 text-primary dark:text-primary">
            <BadgeCheck className="h-3 w-3" />
            <span className="text-[10px] font-bold uppercase tracking-widest">Healthy</span>
          </div>
        )
      )
    },
    {
      key: 'actions',
      label: '',
      className: 'text-right w-20',
      render: (item) => (
        <div className="flex justify-end gap-1">
          <button
            onClick={(e) => { e.stopPropagation(); openEditForm(item) }}
            className="h-8 w-8 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-all flex items-center justify-center"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <VariantManager item={item} onChanged={refreshStock} />
          <DeleteStockButton item={item} />
        </div>
      )
    }
  ]

  const handleScan = useCallback((code: string) => {
    setSearch(code)
    const found = stock.find(i => i.item_name.toLowerCase().includes(code.toLowerCase()))
    if (!found) {
      setForm(prev => ({ ...prev, item_name: code }))
      setShowForm(true)
    }
    setScanning(false)
  }, [stock])

  const filteredStock = stock.filter(item =>
    item.item_name.toLowerCase().includes(search.toLowerCase())
  )
  const lowStockCount = countLowStock(stock)

  if (loading) {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <Skeleton className="h-10 w-48 rounded-lg" />
        <div className="grid gap-4 sm:grid-cols-3">
          {[...Array(3)].map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-[400px] w-full rounded-lg" />
      </div>
    )
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader
        title="Stock Control"
        description="Monitor your warehouse and shelf inventory."
        actions={
          <Button onClick={openCreateForm} className="h-9 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs">
            <Plus className="mr-2 h-3 w-3" />
            New Item
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Total SKUs" value={stock.length.toLocaleString('en-IN')} />

        <StatCard
          label="Low Stock"
          value={lowStockCount.toLocaleString('en-IN')}
          tone={lowStockCount > 0 ? 'warn' : 'default'}
        />

        <StatCard
          label="Out of Stock"
          value={stock.filter((i) => i.quantity === 0).length.toLocaleString('en-IN')}
        />
      </div>

      <div className="space-y-4">
        <div className="flex gap-2">
          <div className="relative flex-1 group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
            <Input
              placeholder="Search SKUs, names, or categories..."
              className="h-9 pl-9 pr-4 rounded-lg border-border bg-background text-sm outline-none placeholder:text-muted-foreground"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => setScanning(s => !s)}
            className={`h-9 w-9 shrink-0 rounded-lg border bg-background flex items-center justify-center transition-colors ${scanning ? 'border-primary text-primary' : 'border-border text-muted-foreground hover:text-primary'}`}
          >
            <Scan className="h-4 w-4" />
          </button>
        </div>
        {scanning && (
          <BarcodeScanner onScan={handleScan} />
        )}

        <Card className="rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <ResponsiveTable
              columns={columns}
              data={filteredStock}
              keyExtractor={(item) => item.id}
              emptyMessage="No inventory items found"
              emptyHint="Adjust your search or add a new item."
              emptyIcon={Package}
              emptyAction={
                <Button variant="outline" size="sm" onClick={openCreateForm}>
                  <Plus className="mr-1 h-3 w-3" />
                  Add item
                </Button>
              }
            />
          </div>
        </Card>
      </div>

      {/* Create/Edit Dialog */}
      <Dialog open={showForm} onOpenChange={(o) => { if (!o) resetForm() }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editItem ? 'Edit Stock Item' : 'Add New Item'}</DialogTitle>
            <DialogDescription>
              {editItem ? 'Update item details below.' : 'Fill in the details to add a new inventory item.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <label htmlFor="st-name" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Item Name *</label>
              <Input
                id="st-name"
                value={form.item_name}
                onChange={(e) => setForm({ ...form, item_name: e.target.value })}
                placeholder="e.g. Premium Basmati Rice"
                className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="st-cat" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Category</label>
                <Input
                  id="st-cat"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  placeholder="e.g. Grocery"
                  className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="st-unit" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Unit</label>
                <Select value={form.unit} onValueChange={(v) => setForm({ ...form, unit: v })}>
                  <SelectTrigger id="st-unit" className="h-9 rounded-lg border-border bg-muted/20 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {units.map(u => (
                      <SelectItem key={u} value={u} className="text-xs">{u}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="st-hsn" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">HSN code</label>
                <Input
                  id="st-hsn"
                  value={form.hsn_code}
                  onChange={(e) => setForm({ ...form, hsn_code: e.target.value })}
                  placeholder="e.g. 1006"
                  className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="st-qty" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Quantity</label>
                <Input
                  id="st-qty"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  placeholder="0"
                  className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="st-min" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Min Stock Level</label>
                <Input
                  id="st-min"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.min_stock_level}
                  onChange={(e) => setForm({ ...form, min_stock_level: e.target.value })}
                  placeholder="0"
                  className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="st-sell" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Selling Price (₹)</label>
                <Input
                  id="st-sell"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.selling_price}
                  onChange={(e) => setForm({ ...form, selling_price: e.target.value })}
                  placeholder="0.00"
                  className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="st-last" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Last Purchase Price (₹)</label>
                <Input
                  id="st-last"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.last_purchase_price}
                  onChange={(e) => setForm({ ...form, last_purchase_price: e.target.value })}
                  placeholder="0.00"
                  className="h-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={resetForm} className="h-9 text-xs font-bold">Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="h-9 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs">
              {saving ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : <Plus className="h-3 w-3 mr-2" />}
              {editItem ? 'Update Item' : 'Add Item'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  )
}
