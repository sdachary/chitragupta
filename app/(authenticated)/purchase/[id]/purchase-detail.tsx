'use client'

import { useState, useEffect } from 'react'
import { api } from '@/lib/api-client'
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

// A purchase is one row of the live ledger (chitragupta.transactions) with
// type = 'expense'. The old purchase_transactions / purchase_items tables went
// with the legacy API, and nothing has written them since — so this page
// reads the transaction instead (KAN-125).
interface PurchaseTransaction {
  id: string
  type: string
  description: string | null
  customer_name: string | null
  amount: number | null
  amount_paise: number | null
  hsn_sac_code: string | null
  gst_rate: number | null
  cgst_amount: number | null
  sgst_amount: number | null
  igst_amount: number | null
  status: string | null
  created_at: string
}

const rupees = (t: PurchaseTransaction) =>
  Number(t.amount_paise ?? Math.round(Number(t.amount || 0) * 100)) / 100

export default function PurchaseDetail({ idPromise }: { idPromise: Promise<{ id: string }> }) {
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
        const txn = await api.get<PurchaseTransaction>(`/transactions/${id}`)
        setPurchase(txn)
      } catch (err) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch purchase:', err)
        setError(err instanceof Error ? err.message : 'Failed to load purchase details')
      } finally {
        setLoading(false)
      }
    }
    fetchPurchase()
  }, [id])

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

  const totalTax =
    Number(purchase.cgst_amount || 0) + Number(purchase.sgst_amount || 0) + Number(purchase.igst_amount || 0)
  const grandTotal = rupees(purchase)

  return (
    <div className="space-y-3 max-w-6xl mx-auto">
      <PageHeader
        backHref="/reports"
        title="Purchase Details"
        description={purchase.customer_name || undefined}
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
              <p className="text-sm font-bold text-foreground">{purchase.customer_name || '—'}</p>
            </div>

            <div className="bg-muted rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                <FileText className="h-3 w-3" />
                Reference
              </div>
              <p className="text-sm font-bold text-foreground font-mono tracking-wide break-all">
                {purchase.id.slice(0, 18)}
              </p>
            </div>

            <div className="bg-muted rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                <Package className="h-3 w-3" />
                Status
              </div>
              <p className="text-sm font-bold text-foreground capitalize">{purchase.status || 'settled'}</p>
              <p className="text-[10px] text-muted-foreground mt-0.5">{purchase.type}</p>
            </div>

            <div className="bg-muted rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                Date
              </div>
              <p className="text-sm font-bold text-foreground">
                {new Date(purchase.created_at).toLocaleDateString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* What was bought */}
      <Card className="border-border bg-background py-0">
        <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
          <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
            <Package className="h-4 w-4 text-primary" />
            Items
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow className="border-border">
                  <TableHead className="px-6 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Description</TableHead>
                  <TableHead className="h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">HSN</TableHead>
                  <TableHead className="h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">GST %</TableHead>
                  <TableHead className="px-6 h-10 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow className="border-border hover:bg-accent transition-colors">
                  <TableCell className="px-5 py-2 text-xs font-bold text-foreground">{purchase.description || '—'}</TableCell>
                  <TableCell className="text-[10px] text-muted-foreground font-mono">{purchase.hsn_sac_code || '—'}</TableCell>
                  <TableCell className="text-xs font-bold text-foreground tabular-nums">
                    {purchase.gst_rate != null ? `${Number(purchase.gst_rate)}%` : '—'}
                  </TableCell>
                  <TableCell className="px-5 py-2 text-right font-bold text-foreground text-xs tabular-nums">
                    ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Totals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Card className="border-border bg-background py-0">
          <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
            <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
              <Landmark className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              TDS Details
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-2">
            <div className="text-center py-6">
              <Landmark className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
              <p className="text-xs text-muted-foreground font-medium">No TDS recorded on this purchase</p>
            </div>
          </CardContent>
        </Card>

        <div className="lg:col-span-2">
          <Card className="border-border bg-card h-full">
            <CardHeader className="px-4 py-4 pb-1">
              <CardTitle className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Purchase Summary</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-2">
              <div className="flex items-center justify-between text-xs py-1">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-bold text-foreground tabular-nums">
                  ₹{Math.max(grandTotal - totalTax, 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs py-1">
                <span className="text-muted-foreground">Total Tax (SGST+CGST+IGST)</span>
                <span className="font-bold text-foreground tabular-nums">₹{totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex items-center justify-between text-sm py-2 border-t border-border">
                <span className="font-bold text-muted-foreground">Grand Total</span>
                <span className="text-lg font-bold tracking-tight text-foreground tabular-nums">
                  ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
