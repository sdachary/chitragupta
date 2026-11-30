'use client'

import { useState, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ShoppingCart, Building2, Landmark, FileText, Package } from 'lucide-react'
import { PageHeader } from '@/components/ui/page-header'

interface PurchaseItem {
  id: string
  item_name: string
  quantity: number
  purchase_price: number
  total_price: number
  hsn_code: string | null
  gst_rate: number
  sgst_amount: number
  cgst_amount: number
  igst_amount: number
}

interface PurchaseTransaction {
  id: string
  supplier_name: string | null
  supplier_gstin: string | null
  supplier_pan: string | null
  total_amount: number
  transaction_date: string
  tds_section: string | null
  tds_rate: number
  tds_amount: number
  tds_deducted: boolean
  reverse_charge: boolean
  invoice_number: string | null
  financial_year: string | null
  notes: string | null
  purchase_items: PurchaseItem[]
}

export default function PurchaseDetail({ idPromise }: { idPromise: Promise<{ id: string }> }) {
  const supabase = useMemo(() => createClient(), [])
  const [purchase, setPurchase] = useState<PurchaseTransaction | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [id, setId] = useState<string | null>(null)

  useEffect(() => {
    idPromise.then(({ id }) => setId(id)).catch(err => { if (process.env.NODE_ENV !== 'production') console.error(err); setError('Failed to resolve ID') })
  }, [idPromise])

  useEffect(() => {
    if (!id) return
    async function fetchPurchase() {
      try {
        const { data, error: fetchError } = await supabase
          .from('purchase_transactions')
          .select('*, purchase_items(*)')
          .eq('id', id)
          .single()

        if (fetchError) throw fetchError
        setPurchase(data as PurchaseTransaction)
      } catch (err) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch purchase:', err)
        setError(err instanceof Error ? err.message : 'Failed to load purchase details')
      } finally {
        setLoading(false)
      }
    }
    fetchPurchase()
  }, [id, supabase])

  if (loading) {
    return (
      <div className="space-y-3 max-w-6xl mx-auto">
        <div className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-lg" />
          <div className="space-y-1">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-48" />
          </div>
        </div>
        <Skeleton className="h-48 rounded-lg" />
        <Skeleton className="h-64 rounded-lg" />
      </div>
    )
  }

  if (error || !purchase) {
    return (
      <div className="space-y-3 max-w-6xl mx-auto">
<PageHeader backHref="/reports" title="Purchase Details" />
        <Card className="border-border bg-background py-0">
          <CardContent className="p-8 text-center">
            <div className="text-red-500 text-sm font-bold mb-2">Error loading purchase</div>
            <div className="text-xs text-muted-foreground">{error || 'Purchase not found'}</div>
          </CardContent>
        </Card>
      </div>
    )
  }

  const tdsNetPayable = purchase.tds_deducted
    ? purchase.total_amount - purchase.tds_amount
    : purchase.total_amount

  const subtotal = purchase.purchase_items.reduce(
    (sum, item) => sum + Number(item.quantity) * Number(item.purchase_price),
    0
  )
  const totalTax = purchase.purchase_items.reduce(
    (sum, item) => sum + Number(item.sgst_amount) + Number(item.cgst_amount) + Number(item.igst_amount),
    0
  )

  return (
    <div className="space-y-3 max-w-6xl mx-auto">
      <PageHeader
        backHref="/reports"
        title="Purchase Details"
        description={purchase.invoice_number ? `Invoice ${purchase.invoice_number}` : purchase.supplier_name || undefined}
      />

      {/* Purchase Header */}
      <Card className="border-border bg-background py-0">
        <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
          <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
            <ShoppingCart className="h-4 w-4 text-primary" />
            Purchase Details
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-primary/10 rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-primary mb-1">
                <Building2 className="h-3 w-3" />
                Supplier
              </div>
              <p className="text-sm font-bold text-foreground">{purchase.supplier_name || '—'}</p>
              {purchase.supplier_gstin && (
                <p className="text-[10px] text-muted-foreground mt-0.5 font-mono tracking-wide">GSTIN: {purchase.supplier_gstin}</p>
              )}
              {purchase.supplier_pan && (
                <p className="text-[10px] text-muted-foreground font-mono tracking-wide">PAN: {purchase.supplier_pan}</p>
              )}
            </div>

            <div className="bg-muted rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                <FileText className="h-3 w-3" />
                Invoice
              </div>
              <p className="text-sm font-bold text-foreground font-mono tracking-wide">
                {purchase.invoice_number || '—'}
              </p>
              {purchase.financial_year && (
                <p className="text-[10px] text-muted-foreground mt-0.5">FY: {purchase.financial_year}</p>
              )}
            </div>

            <div className="bg-muted rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                <Package className="h-3 w-3" />
                Items
              </div>
              <p className="text-sm font-bold text-foreground">
                {purchase.purchase_items.length}
              </p>
              <p className="text-[10px] text-muted-foreground mt-0.5">line items</p>
            </div>

            <div className="bg-muted rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                Date
              </div>
              <p className="text-sm font-bold text-foreground">
                {new Date(purchase.transaction_date).toLocaleDateString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </p>
              {purchase.notes && (
                <p className="text-[10px] text-muted-foreground mt-0.5 italic">{purchase.notes}</p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Line Items Table */}
      <Card className="border-border bg-background py-0">
        <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
          <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
            <Package className="h-4 w-4 text-primary" />
            Line Items
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow className="border-border">
                  <TableHead className="px-6 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Item Name</TableHead>
                  <TableHead className="h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">HSN</TableHead>
                  <TableHead className="h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Qty</TableHead>
                  <TableHead className="h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Price</TableHead>
                  <TableHead className="h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">GST %</TableHead>
                  <TableHead className="h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Tax</TableHead>
                  <TableHead className="px-6 h-10 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {purchase.purchase_items.map((item) => {
                  const tax = Number(item.sgst_amount) + Number(item.cgst_amount) + Number(item.igst_amount)
                  return (
                    <TableRow key={item.id} className="border-border hover:bg-accent transition-colors">
                      <TableCell className="px-5 py-2 text-xs font-bold text-foreground">{item.item_name}</TableCell>
                      <TableCell className="text-[10px] text-muted-foreground font-mono">{item.hsn_code || '—'}</TableCell>
                      <TableCell className="text-xs font-bold text-foreground tabular-nums">{Number(item.quantity)}</TableCell>
                      <TableCell className="text-xs font-medium text-muted-foreground tabular-nums">
                        ₹{Number(item.purchase_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-xs font-bold text-foreground tabular-nums">{Number(item.gst_rate)}%</TableCell>
                      <TableCell className="text-xs font-medium text-muted-foreground tabular-nums">
                        ₹{tax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="px-5 py-2 text-right font-bold text-foreground text-xs tabular-nums">
                        ₹{Number(item.total_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </TableCell>
                    </TableRow>
                  )
                })}
                {purchase.purchase_items.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="py-12 text-center text-muted-foreground text-xs font-bold uppercase tracking-widest">
                      No line items found
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Totals & TDS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* TDS Card */}
        <Card className="border-border bg-background py-0">
          <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
            <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
              <Landmark className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              TDS Details
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-2">
            {purchase.tds_section && purchase.tds_deducted ? (
              <>
                <div className="flex items-center justify-between text-xs py-1">
                  <span className="text-muted-foreground">Section</span>
                  <span className="font-bold text-foreground">{purchase.tds_section}</span>
                </div>
                <div className="flex items-center justify-between text-xs py-1">
                  <span className="text-muted-foreground">Rate</span>
                  <span className="font-bold text-foreground">{Number(purchase.tds_rate)}%</span>
                </div>
                <div className="flex items-center justify-between text-xs py-1">
                  <span className="text-muted-foreground">Taxable Amount</span>
                  <span className="font-bold text-foreground tabular-nums">
                    ₹{purchase.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs py-1 border-t border-border">
                  <span className="text-muted-foreground">TDS Amount</span>
                  <span className="font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                    -₹{Number(purchase.tds_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs py-1">
                  <span className="text-muted-foreground">Reverse Charge</span>
                  <span className="font-bold text-foreground">{purchase.reverse_charge ? 'Yes' : 'No'}</span>
                </div>
              </>
            ) : (
              <div className="text-center py-6">
                <Landmark className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                <p className="text-xs text-muted-foreground font-medium">No TDS deducted</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Summary Card - spans 2 cols */}
        <div className="lg:col-span-2">
          <Card className="border-border bg-card h-full">
            <CardHeader className="px-4 py-4 pb-1">
              <CardTitle className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Purchase Summary</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-2">
              <div className="flex items-center justify-between text-xs py-1">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-bold text-foreground tabular-nums">₹{subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex items-center justify-between text-xs py-1">
                <span className="text-muted-foreground">Total Tax (SGST+CGST+IGST)</span>
                <span className="font-bold text-foreground tabular-nums">₹{totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
              {purchase.tds_deducted && (
                <div className="flex items-center justify-between text-xs py-1">
                  <span className="text-muted-foreground">TDS ({purchase.tds_section})</span>
                  <span className="font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                    -₹{Number(purchase.tds_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between text-sm py-2 border-t border-border">
                <span className="font-bold text-muted-foreground">Grand Total</span>
                <span className="text-lg font-bold tracking-tight text-foreground tabular-nums">
                  ₹{purchase.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              {purchase.tds_deducted && (
                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-muted-foreground">Net Payable</span>
                  <span className="font-bold text-primary tabular-nums">
                    ₹{tdsNetPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
