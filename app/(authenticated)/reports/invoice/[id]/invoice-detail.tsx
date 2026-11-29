'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { buildInvoiceHtml } from '@/components/invoice-print'
import { PageHeader } from '@/components/ui/page-header'
import { EmptyState } from '@/components/ui/empty-state'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { ArrowLeft, Printer, FileText, Truck, Calendar, User, Building2, Hash, Receipt, BadgeIndianRupee } from 'lucide-react'

interface SalesItem {
  id: string
  item_name: string
  // Both nullable: a sales_items row written before variants/batches existed has
  // neither, and must keep printing exactly as it did.
  variant_label?: string | null
  batch_label?: string | null
  quantity: number
  unit_price: number
  gst_rate: number
  total_price: number
}

/**
 * What the invoice line reads as. A line with no variant and no lot returns
 * the bare item name, byte-identical to how every historical invoice prints.
 */
function lineDescription(item: SalesItem): string {
  const variant = item.variant_label?.trim()
  const batch = item.batch_label?.trim()
  const parts = [item.item_name]
  if (variant) parts.push(variant)
  if (batch) parts.push(`Lot ${batch}`)
  return parts.join(' — ')
}

interface SalesTransaction {
  id: string
  invoice_number: string
  customer_name: string | null
  customer_gstin: string | null
  customer_pan: string | null
  customer_phone: string | null
  mode: string
  total_amount: number
  tax_amount: number
  discount_amount: number
  net_amount: number
  sgst_amount: number
  cgst_amount: number
  igst_amount: number
  cess_amount: number
  irn: string | null
  acknum: string | null
  ewaybill: string | null
  payment_method: string | null
  created_at: string
  sales_items: SalesItem[]
}

export default function InvoiceDetailClient() {
  const params = useParams()
  const id = params.id as string
  const supabase = useMemo(() => createClient(), [])

  const [txn, setTxn] = useState<SalesTransaction | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function loadInvoice() {
      try {
        const { data, error: fetchError } = await supabase
          .from('sales_transactions')
          .select('*, sales_items(*)')
          .eq('id', id)
          .single()
        if (fetchError) throw fetchError
        if (!data) throw new Error('Invoice not found')
        setTxn(data as SalesTransaction)
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to load invoice'
        setError(message)
      } finally {
        setLoading(false)
      }
    }
    loadInvoice()
  }, [id, supabase])

  const handlePrint = useCallback(() => {
    if (!txn) return
    const items = (txn.sales_items || []).map(i => ({
      item_name: lineDescription(i),
      quantity: i.quantity,
      unit_price: i.unit_price,
      total_price: i.total_price,
      gst_rate: i.gst_rate || undefined,
    }))
    const html = buildInvoiceHtml({
      invoice_number: txn.invoice_number,
      created_at: txn.created_at,
      customer_name: txn.customer_name || 'Walk-in Customer',
      customer_gstin: txn.customer_gstin || undefined,
      customer_pan: txn.customer_pan || undefined,
      customer_phone: txn.customer_phone || undefined,
      mode: txn.mode,
      items,
      total_amount: txn.total_amount || 0,
      tax_amount: txn.tax_amount || 0,
      sgst_amount: txn.sgst_amount || 0,
      cgst_amount: txn.cgst_amount || 0,
      igst_amount: txn.igst_amount || 0,
      net_amount: txn.net_amount || 0,
      irn: txn.irn || undefined,
      acknum: txn.acknum || undefined,
      payment_method: txn.payment_method || undefined,
    })
    const win = window.open('', '_blank')
    if (!win) return
    win.document.write(html)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 300)
  }, [txn])

  const taxableValue = txn
    ? (txn.sales_items || []).reduce((sum, i) => sum + (i.quantity * i.unit_price), 0)
    : 0

  if (loading) {
    return (
      <div className="space-y-4 max-w-4xl mx-auto">
        <Skeleton className="h-6 w-48 rounded-xl" />
        <Skeleton className="h-32 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-40 w-full rounded-2xl" />
      </div>
    )
  }

  if (error || !txn) {
    return (
      <div className="max-w-4xl mx-auto text-center py-16 space-y-4">
        <div className="h-14 w-14 bg-red-500/10 border border-red-500/20 rounded-2xl flex items-center justify-center mx-auto">
          <FileText className="h-6 w-6 text-red-600 dark:text-red-400" />
        </div>
        <p className="text-sm font-bold text-foreground">{error || 'Invoice not found'}</p>
        <Link
          href="/reports"
          className="inline-flex items-center gap-2 text-xs font-bold text-primary hover:text-primary/90 transition-colors"
        >
          <ArrowLeft className="h-3 w-3" />
          Back to Reports
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto print:space-y-2">
      {/* Header */}
      <div className="print:hidden">
        <PageHeader
          backHref="/reports"
          title={txn.invoice_number}
          description={`${txn.mode} · ${new Date(txn.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`}
          actions={
            <Button onClick={handlePrint} variant="outline" className="border-border text-xs font-bold text-muted-foreground">
              <Printer className="h-4 w-4 mr-2" />
              Print Invoice
            </Button>
          }
        />
      </div>

      {/* Invoice Header Card */}
      <Card className="bg-background overflow-hidden">
        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between">
            <div className="space-y-3">
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-1">
                  <Hash className="h-3 w-3" />
                  Invoice Number
                </div>
                <p className="text-lg font-bold text-foreground font-mono">{txn.invoice_number}</p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-1">
                  <Calendar className="h-3 w-3" />
                  Date
                </div>
                <p className="text-sm font-medium text-foreground">
                  {new Date(txn.created_at).toLocaleDateString('en-IN', {
                    day: '2-digit', month: 'long', year: 'numeric',
                  })}
                </p>
              </div>
            </div>
            <span className={`inline-flex items-center rounded-md px-3 py-1 text-[10px] font-bold uppercase tracking-wider ${
              txn.mode === 'GST Bill' ? 'bg-primary/10 border border-primary/20 text-primary' :
              txn.mode === 'Bill' ? 'bg-muted text-muted-foreground' :
              'bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400'
            }`}>
              {txn.mode}
            </span>
          </div>

          <div className="h-px bg-muted" />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                <User className="h-3 w-3" />
                Customer
              </div>
              <p className="text-sm font-bold text-foreground">{txn.customer_name || 'Walk-in Customer'}</p>
              {txn.customer_phone && (
                <p className="text-xs text-muted-foreground font-mono tabular-nums">{txn.customer_phone}</p>
              )}
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                <Building2 className="h-3 w-3" />
                GSTIN
              </div>
              <p className="text-sm font-bold text-foreground font-mono">
                {txn.customer_gstin || <span className="text-muted-foreground">—</span>}
              </p>
              {txn.customer_pan && (
                <p className="text-xs text-muted-foreground">PAN: <span className="font-mono">{txn.customer_pan}</span></p>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* Line Items Table */}
      <Card className="bg-background overflow-hidden">
        <div className="p-3 border-b border-border flex items-center gap-2">
          <Receipt className="h-4 w-4 text-muted-foreground" />
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
            Line Items
          </span>
          <span className="ml-auto text-[10px] font-bold text-muted-foreground">
            {(txn.sales_items || []).length} item{(txn.sales_items || []).length !== 1 ? 's' : ''}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="px-5 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider text-muted-foreground">#</th>
                <th className="px-5 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Item</th>
                <th className="px-5 py-2.5 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Qty</th>
                <th className="px-5 py-2.5 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Unit Price</th>
                <th className="px-5 py-2.5 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">GST %</th>
                <th className="px-5 py-2.5 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total</th>
              </tr>
            </thead>
            <tbody>
              {(txn.sales_items || []).length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState icon={Receipt} title="No line items" hint="This invoice has no line items recorded." />
                  </td>
                </tr>
              ) : (
                (txn.sales_items || []).map((item, i) => (
                  <tr key={item.id} className="border-b border-border hover:bg-accent transition-colors">
                    <td className="px-5 py-3 text-xs font-bold text-muted-foreground tabular-nums">{i + 1}</td>
                    <td className="px-5 py-3 text-xs font-bold text-foreground">{lineDescription(item)}</td>
                    <td className="px-5 py-3 text-xs font-medium text-muted-foreground text-center tabular-nums">{item.quantity}</td>
                    <td className="px-5 py-3 text-xs font-medium text-muted-foreground text-right font-mono tabular-nums">₹{Number(item.unit_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                    <td className="px-5 py-3 text-xs font-medium text-muted-foreground text-right tabular-nums">{item.gst_rate > 0 ? `${item.gst_rate}%` : '—'}</td>
                    <td className="px-5 py-3 text-xs font-bold text-foreground text-right font-mono tabular-nums">₹{Number(item.total_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Tax Summary */}
      <Card className="bg-background overflow-hidden">
        <div className="p-3 border-b border-border flex items-center gap-2">
          <BadgeIndianRupee className="h-4 w-4 text-muted-foreground" />
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Tax Summary</span>
        </div>
        <div className="p-5">
          <div className="max-w-xs ml-auto space-y-2">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span className="font-medium">Taxable Value</span>
              <span className="font-bold text-foreground font-mono tabular-nums">₹{taxableValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
            {txn.sgst_amount > 0 && (
              <div className="flex justify-between text-xs">
                <span className="font-medium text-primary">SGST</span>
                <span className="font-bold text-foreground font-mono tabular-nums">₹{Number(txn.sgst_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
            )}
            {txn.cgst_amount > 0 && (
              <div className="flex justify-between text-xs">
                <span className="font-medium text-primary">CGST</span>
                <span className="font-bold text-foreground font-mono tabular-nums">₹{Number(txn.cgst_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
            )}
            {txn.igst_amount > 0 && (
              <div className="flex justify-between text-xs">
                <span className="font-medium text-primary">IGST</span>
                <span className="font-bold text-foreground font-mono tabular-nums">₹{Number(txn.igst_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
            )}
            {txn.cess_amount > 0 && (
              <div className="flex justify-between text-xs">
                <span className="font-medium text-amber-600 dark:text-amber-400">Cess</span>
                <span className="font-bold text-foreground font-mono tabular-nums">₹{Number(txn.cess_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
            )}
            <div className="flex justify-between text-xs">
              <span className="font-medium text-muted-foreground">Total Tax</span>
              <span className="font-bold text-primary font-mono tabular-nums">₹{Number(txn.tax_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="pt-2 border-t border-border flex justify-between">
              <span className="text-sm font-bold text-foreground">Grand Total</span>
              <span className="text-sm font-bold text-primary font-mono tabular-nums">₹{Number(txn.net_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
          </div>
        </div>
      </Card>

      {/* IRN / E-Way Bill Info */}
      {(txn.irn || txn.ewaybill) && (
        <Card className="bg-background overflow-hidden">
          <div className="p-3 border-b border-border flex items-center gap-2">
            <Truck className="h-4 w-4 text-muted-foreground" />
            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Compliance Info</span>
          </div>
          <div className="p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              {txn.irn && (
                <div className="space-y-1">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">IRN</p>
                  <p className="text-xs font-mono font-bold text-foreground break-all">{txn.irn}</p>
                </div>
              )}
              {txn.acknum && (
                <div className="space-y-1">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Ack No</p>
                  <p className="text-xs font-mono font-bold text-foreground">{txn.acknum}</p>
                </div>
              )}
              {txn.ewaybill && (
                <div className="space-y-1">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">E-Way Bill</p>
                  <p className="text-xs font-mono font-bold text-primary">{txn.ewaybill}</p>
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Print hint */}
      <p className="text-center text-[10px] font-bold text-muted-foreground print:hidden">
        <Printer className="h-3 w-3 inline mr-1" />
        Use the Print button above to generate a print-ready invoice
      </p>
    </div>
  )
}
