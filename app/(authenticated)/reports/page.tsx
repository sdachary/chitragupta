'use client'

import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api-client'
import { exportExcel } from '@/lib/export'
import { buildInvoiceHtml } from '@/components/invoice-print'
import { PageHeader } from '@/components/ui/page-header'
import { StatCard } from '@/components/ui/stat-card'
import { Card } from '@/components/ui/card'
import { ReportTable } from '@/components/ui/report-table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import Link from 'next/link'
import { FileText, Loader2, Truck, Printer, ClipboardList, Package, ExternalLink, Landmark, FileCheck2 } from 'lucide-react'
import { toast } from 'sonner'
import { Skeleton } from '@/components/ui/skeleton'

// The live ledger (chitragupta.transactions) is what every report reads now.
//
// The page used to run five PostgREST queries as the `anon` role against
// sales_transactions / gst_records / tds_records / purchase_transactions —
// tables that no longer have a writer and that the anon role cannot read at
// all, so every tab came back empty and every error was swallowed (KAN-125).
// A sale is a transaction of type 'income', a purchase one of type 'expense'.

interface InvoiceLine {
  item_name: string
  quantity: number
  unit_price: number
  total_price: number
  gst_rate?: number
  hsn_code?: string | null
  variant_label?: string | null
  batch_label?: string | null
}

interface InvoiceDoc {
  invoice_number: string
  items: InvoiceLine[]
  subtotal: number
  tax_amount: number
  total: number
}

interface LiveTxn {
  id: string
  type: string
  description: string | null
  customer_name: string | null
  customer_gstin: string | null
  amount: number | null
  amount_paise: number | null
  taxable_value_paise: number | null
  gst_rate: number | null
  cgst_amount: number | null
  sgst_amount: number | null
  igst_amount: number | null
  hsn_sac_code: string | null
  invoice_type: string | null
  place_of_supply: string | null
  irn: string | null
  status: string | null
  created_at: string
  invoice?: InvoiceDoc | null
  einvoice?: { id: string; status: string; irn: string | null } | null
  ewaybill?: { id: string; ewaybill_number: string; status: string } | null
}

interface SalesTransaction {
  id: string
  invoice_number: string
  customer_name: string | null
  customer_gstin: string | null
  mode: string
  total_amount: number
  tax_amount: number
  sgst_amount: number
  cgst_amount: number
  igst_amount: number
  net_amount: number
  irn: string | null
  irn_requested: boolean
  ewaybill: string | null
  created_at: string
  items: InvoiceLine[]
}

interface GSTRecord {
  id: string
  period_month: number
  period_year: number
  taxable_value: number
  sgst: number
  cgst: number
  igst: number
  total_gst: number
  created_at: string
}

interface TDSRecord {
  id: string
  section: string
  rate: number
  taxable_amount: number
  tds_amount: number
  deductee_name: string
  deductee_pan: string | null
  period_month: number
  period_year: number
  certificate_issued: boolean
  // Whether the deduction is already in a filed return is not recorded by the
  // API, so it stays unknown rather than being reported as "Pending".
  filed_in_return: boolean | null
  created_at: string
}

interface PurchaseTransaction {
  id: string
  supplier_name: string
  total_amount: number
  tds_section: string | null
  tds_rate: number
  tds_amount: number
  tds_deducted: boolean
  transaction_date: string
}

// Money is integer paise in the ledger; the page shows rupees.
const rupees = (t: LiveTxn) => Number(t.amount_paise ?? Math.round(Number(t.amount || 0) * 100)) / 100
const taxOf = (t: LiveTxn) => Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0) + Number(t.igst_amount || 0)

const modeOf = (t: LiveTxn) =>
  t.invoice_type === 'regular' ? 'GST Bill' : t.invoice_type === 'bill_of_supply' ? 'Bill' : 'Invoice'

const refOf = (t: LiveTxn) => t.invoice?.invoice_number || `#${t.id.slice(0, 8).toUpperCase()}`

function toSale(t: LiveTxn): SalesTransaction {
  return {
    id: t.id,
    invoice_number: refOf(t),
    customer_name: t.customer_name,
    customer_gstin: t.customer_gstin,
    mode: modeOf(t),
    total_amount: rupees(t),
    tax_amount: taxOf(t),
    sgst_amount: Number(t.sgst_amount || 0),
    cgst_amount: Number(t.cgst_amount || 0),
    igst_amount: Number(t.igst_amount || 0),
    net_amount: rupees(t),
    irn: t.irn,
    irn_requested: Boolean(t.einvoice),
    ewaybill: t.ewaybill?.ewaybill_number || null,
    created_at: t.created_at,
    items: t.invoice?.items || [],
  }
}

// GST is not filed as a separate record any more — it accrues on the ledger.
// One row per month, from the tax the month's sales carried.
function gstByMonth(sales: LiveTxn[]): GSTRecord[] {
  const months = new Map<string, GSTRecord>()
  for (const t of sales) {
    const d = new Date(t.created_at)
    const key = `${d.getFullYear()}-${d.getMonth() + 1}`
    const row = months.get(key) || {
      id: key,
      period_month: d.getMonth() + 1,
      period_year: d.getFullYear(),
      taxable_value: 0,
      sgst: 0,
      cgst: 0,
      igst: 0,
      total_gst: 0,
      created_at: t.created_at,
    }
    row.taxable_value += Number(t.taxable_value_paise ?? 0) / 100
    row.sgst += Number(t.sgst_amount || 0)
    row.cgst += Number(t.cgst_amount || 0)
    row.igst += Number(t.igst_amount || 0)
    row.total_gst = row.sgst + row.cgst + row.igst
    if (t.created_at > row.created_at) row.created_at = t.created_at
    months.set(key, row)
  }
  return [...months.values()].sort((a, b) => b.period_year - a.period_year || b.period_month - a.period_month)
}

// A row of chitragupta.tds_tracking, as the API returns it.
interface TdsEntry {
  id: string
  amount: number | null
  amount_paise: number | null
  recipient_name: string | null
  recipient_tan: string | null
  tds_rate: number | null
  tds_amount: number | null
  tds_amount_paise: number | null
  certificate_no: string | null
  filing_period: string | null
  section_code: string | null
  created_at: string
}

function toTds(e: TdsEntry): TDSRecord {
  const d = new Date(e.created_at)
  const period = typeof e.filing_period === 'string' ? /^(\d{4})-(\d{1,2})$/.exec(e.filing_period) : null
  return {
    id: e.id,
    section: e.section_code || '—',
    rate: Number(e.tds_rate || 0),
    taxable_amount: Number(e.amount_paise ?? Math.round(Number(e.amount || 0) * 100)) / 100,
    tds_amount: Number(e.tds_amount_paise ?? Math.round(Number(e.tds_amount || 0) * 100)) / 100,
    deductee_name: e.recipient_name || '—',
    deductee_pan: e.recipient_tan,
    period_month: period ? Number(period[2]) : d.getMonth() + 1,
    period_year: period ? Number(period[1]) : d.getFullYear(),
    certificate_issued: Boolean(e.certificate_no),
    filed_in_return: null,
    created_at: e.created_at,
  }
}

function toPurchase(t: LiveTxn): PurchaseTransaction {
  return {
    id: t.id,
    supplier_name: t.customer_name || '—',
    total_amount: rupees(t),
    // TDS on a purchase is recorded in tds_tracking, not on the ledger row.
    tds_section: null,
    tds_rate: 0,
    tds_amount: 0,
    tds_deducted: false,
    transaction_date: t.created_at,
  }
}


export default function ReportsPage() {
  const [sales, setSales] = useState<SalesTransaction[]>([])
  const [gstRecords, setGstRecords] = useState<GSTRecord[]>([])
  const [tdsRecords, setTdsRecords] = useState<TDSRecord[]>([])
  const [purchases, setPurchases] = useState<PurchaseTransaction[]>([])
  const [loading, setLoading] = useState(true)
  const [ewbDialogOpen, setEwbDialogOpen] = useState(false)
  const [selectedTx, setSelectedTx] = useState<SalesTransaction | null>(null)
  const [ewbFromAddress, setEwbFromAddress] = useState('')
  const [ewbVehicleNumber, setEwbVehicleNumber] = useState('')
  const [ewbVehicleType, setEwbVehicleType] = useState('')
  const [ewbDistance, setEwbDistance] = useState('')
  const [ewbToAddress, setEwbToAddress] = useState('')
  const [ewbGenerating, setEwbGenerating] = useState(false)
  const [irnBusy, setIrnBusy] = useState<string | null>(null)
  const [irnGenTx, setIrnGenTx] = useState<SalesTransaction | null>(null)
  // Buyer master data does not exist in Bepara; NIC mandates a buyer address.
  const [buyerAddr1, setBuyerAddr1] = useState('')
  const [buyerLoc, setBuyerLoc] = useState('')
  const [buyerPin, setBuyerPin] = useState('')
  const [profile, setProfile] = useState<Record<string, string> | null>(null)

  useEffect(() => {
    async function fetchReports() {
      try {
        // include=documents brings the bill, the e-invoice request and the
        // e-way bill behind each ledger row — the ledger rows carry none of
        // them. One call, one round trip.
        const [salesRes, purchasesRes, tdsRes, profileRes] = await Promise.all([
          api.get<{ transactions: LiveTxn[] }>('/transactions?type=income&limit=200&include=documents'),
          api.get<{ transactions: LiveTxn[] }>('/transactions?type=expense&limit=200'),
          api.get<{ tdsEntries: TdsEntry[] }>('/tds'),
          api.get<{ profile: Record<string, string> }>('/profile'),
        ])

        const saleTxns = salesRes.transactions || []
        setSales(saleTxns.map(toSale))
        setGstRecords(gstByMonth(saleTxns))
        setTdsRecords((tdsRes.tdsEntries || []).map(toTds))
        setPurchases((purchasesRes.transactions || []).map(toPurchase))
        setProfile(profileRes.profile || null)
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch reports:', error)
      } finally {
        setLoading(false)
      }
    }
    fetchReports()
  }, [])

  // Slow network message: if fetch takes > 8s, show message; keep stale + spinner
  const [slowNetworkWarning, setSlowNetworkWarning] = useState<string | null>(null)
  useEffect(() => {
    if (!loading) return
    const t = setTimeout(() => setSlowNetworkWarning('Taking longer than usual — still working…'), 8000)
    return () => { clearTimeout(t); setSlowNetworkWarning(null) }
  }, [loading])

  const handleComingSoon = (format: string) => {
    toast.info(`${format} export coming soon!`)
  }

  const exportSalesExcel = useCallback(() => {
    if (!sales.length) { toast.error('No sales data'); return }
    exportExcel(sales.map(r => ({
      Date: new Date(r.created_at).toLocaleDateString('en-IN'),
      Invoice: r.invoice_number,
      Customer: r.customer_name || 'Walk-in',
      Mode: r.mode,
      Amount: r.net_amount,
      Tax: r.tax_amount,
      'E-Invoice': r.irn ? 'Issued' : r.mode === 'GST Bill' ? 'Pending' : 'N/A',
      'E-Way Bill': r.ewaybill || 'N/A',
    })), `sales_${new Date().toISOString().split('T')[0]}`)
    toast.success('Sales exported')
  }, [sales])

  const exportGstExcel = useCallback(() => {
    if (!gstRecords.length) { toast.error('No GST data'); return }
    exportExcel(gstRecords.map(r => ({
      Period: `${r.period_month}/${r.period_year}`,
      'Taxable Value': r.taxable_value,
      SGST: r.sgst || 0,
      CGST: r.cgst || 0,
      IGST: r.igst || 0,
      'Total Tax': r.total_gst,
      Filed: new Date(r.created_at).toLocaleDateString('en-IN'),
    })), `gst_${new Date().toISOString().split('T')[0]}`)
    toast.success('GST records exported')
  }, [gstRecords])

  const exportTdsExcel = useCallback(() => {
    if (!tdsRecords.length) { toast.error('No TDS data'); return }
    exportExcel(tdsRecords.map(r => ({
      Date: new Date(r.created_at).toLocaleDateString('en-IN'),
      Deductee: r.deductee_name,
      Section: r.section,
      Rate: `${r.rate}%`,
      'Taxable Value': r.taxable_amount,
      'TDS Amount': r.tds_amount,
      PAN: r.deductee_pan || '',
      Status: r.filed_in_return === null ? 'Recorded' : r.filed_in_return ? 'Filed' : 'Pending',
    })), `tds_${new Date().toISOString().split('T')[0]}`)
    toast.success('TDS records exported')
  }, [tdsRecords])

  const exportPurchaseExcel = useCallback(() => {
    if (!purchases.length) { toast.error('No purchase data'); return }
    exportExcel(purchases.map(r => ({
      Date: new Date(r.transaction_date).toLocaleDateString('en-IN'),
      Supplier: r.supplier_name,
      Amount: r.total_amount,
      'TDS Section': r.tds_section || '',
      'TDS Amount': r.tds_deducted ? r.tds_amount : 0,
      'Net Paid': r.total_amount - (r.tds_deducted ? r.tds_amount : 0),
    })), `purchases_${new Date().toISOString().split('T')[0]}`)
    toast.success('Purchase records exported')
  }, [purchases])

  const printInvoice = useCallback((sale: SalesTransaction) => {
    const html = buildInvoiceHtml({
      invoice_number: sale.invoice_number,
      created_at: sale.created_at,
      customer_name: sale.customer_name || 'Walk-in Customer',
      customer_gstin: sale.customer_gstin || undefined,
      mode: sale.mode,
      // The lines live on the invoice document, not on the ledger row.
      items: sale.items.map((i) => ({
        item_name: [i.item_name, i.variant_label, i.batch_label ? `Lot ${i.batch_label}` : null]
          .filter(Boolean)
          .join(' — '),
        quantity: Number(i.quantity),
        unit_price: Number(i.unit_price),
        total_price: Number(i.total_price),
        gst_rate: i.gst_rate || undefined,
        hsn_code: i.hsn_code || undefined,
      })),
      total_amount: sale.total_amount || 0,
      tax_amount: sale.tax_amount || 0,
      sgst_amount: sale.sgst_amount || 0,
      cgst_amount: sale.cgst_amount || 0,
      igst_amount: sale.igst_amount || 0,
      net_amount: sale.net_amount || 0,
      irn: sale.irn || undefined,
      shop_name: profile?.shop_name || undefined,
      owner_name: profile?.owner_name || undefined,
      address: profile?.address || undefined,
      gstin: profile?.gstin || undefined,
    })
    const win = window.open('', '_blank')
    if (!win) return
    win.document.write(html)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 300)
  }, [profile])

  const openEwbDialog = (tx: SalesTransaction) => {
    setSelectedTx(tx)
    setEwbFromAddress(profile?.address || '')
    setEwbVehicleNumber('')
    setEwbVehicleType('')
    setEwbDistance('')
    setEwbToAddress('')
    setEwbDialogOpen(true)
  }

  const generateEwayBill = async () => {
    if (!selectedTx) return
    if (!ewbVehicleNumber) {
      toast.error('Vehicle number is required')
      return
    }

    setEwbGenerating(true)

    try {
      // The live route: POST /transactions/:txn_id/e-waybill. The old call
      // went to /ewaybill, which does not exist.
      //
      // The number comes from the GST portal. Until the portal is connected
      // the API records the request and sends no number, and the page says
      // that — a made-up number would look like the government's (KAN-131).
      const bill = await api.post<{ ewaybill_number: string | null; portal_connected?: boolean; message?: string }>(
        `/transactions/${selectedTx.id}/e-waybill`,
        {
          vehicle_number: ewbVehicleNumber,
          transport_mode: ewbVehicleType || 'Road',
          distance_km: parseInt(ewbDistance) || 0,
          from_address: ewbFromAddress || null,
          to_address: ewbToAddress || null,
        },
      )

      if (bill.ewaybill_number) {
        toast.success(`E-Way Bill ${bill.ewaybill_number} issued`)
      } else {
        toast.info(bill.message || 'The e-way bill request has been recorded. No number yet — the GST portal is not connected.')
      }
      setEwbDialogOpen(false)
      await refreshSales()
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to generate E-Way Bill'
      toast.error(message)
    } finally {
      setEwbGenerating(false)
    }
  }

  const refreshSales = useCallback(async () => {
    const res = await api.get<{ transactions: LiveTxn[] }>('/transactions?type=income&limit=200&include=documents')
    setSales((res.transactions || []).map(toSale))
  }, [])

  // The e-invoice endpoint records the request and, when the GST portal is
  // connected, asks it for the IRN. Until then there is nothing to
  // authenticate against and no IRN to hand back. The UI says so rather than
  // showing a "Pending" that never resolves.
  const callEinvoice = async (tx: SalesTransaction, extra: Record<string, string> = {}) => {
    setIrnBusy(tx.id)
    try {
      const res = await api.post<{ irn: string | null; portal_connected?: boolean; message?: string }>(
        `/transactions/${tx.id}/e-invoice`,
        {
          buyer_gstin: tx.customer_gstin || undefined,
          buyer_name: tx.customer_name || undefined,
          buyer_address: [buyerAddr1, buyerLoc, buyerPin].filter(Boolean).join(', ') || null,
          total_value: tx.total_amount,
          ...extra,
        },
      )
      if (res?.irn) {
        toast.success(`IRN ${res.irn} issued`)
      } else {
        toast.info(res?.message || 'E-invoice request saved. No IRN yet — the GST portal connection is not configured.')
      }
      setIrnGenTx(null)
      await refreshSales()
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'e-Invoice request failed')
    } finally {
      setIrnBusy(null)
    }
  }

  const openIrnDialog = (tx: SalesTransaction) => {
    setIrnGenTx(tx)
    setBuyerAddr1('')
    setBuyerLoc('')
    setBuyerPin('')
  }

  if (loading) {
    return (
      <div className="space-y-4 max-w-6xl mx-auto">
        <Skeleton className="h-10 w-48 rounded-xl" />
        <div className="grid gap-4 sm:grid-cols-3">
          {[...Array(3)].map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-[400px] w-full rounded-2xl" />
      </div>
    )
  }

  const totalSales = sales.reduce((acc, s) => acc + s.net_amount, 0)
  const totalGst = gstRecords.reduce((acc, g) => acc + g.total_gst, 0)
  const totalTds = tdsRecords.reduce((acc, t) => acc + t.tds_amount, 0)


  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      <PageHeader
        title="Reports"
        description="Sales, GST, TDS and purchase ledgers with Excel export."
      />

      {/* Slow network message */}
      {slowNetworkWarning && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-center gap-2">
          <Loader2 className="h-4 w-4 text-amber-600 animate-spin" />
          <span className="text-sm text-amber-800 font-medium">{slowNetworkWarning}</span>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Gross Revenue"
          value={`₹${totalSales.toLocaleString('en-IN')}`}
        />
        <StatCard label="Invoices (loaded)" value={String(sales.length)} />
        <StatCard
          label="GST Accrued"
          value={`₹${totalGst.toLocaleString('en-IN')}`}
        />
        <StatCard label="TDS Deducted" value={`₹${totalTds.toLocaleString('en-IN')}`} tone="warn" />
      </div>

      <Tabs defaultValue="sales" className="space-y-4">
        <TabsList className="w-fit">
          <TabsTrigger value="sales" className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider">Sales Ledger</TabsTrigger>
          <TabsTrigger value="gst" className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider">GST Compliance</TabsTrigger>
          <TabsTrigger value="tds" className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider">TDS Records</TabsTrigger>
          <TabsTrigger value="purchases" className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider">Purchases</TabsTrigger>
          <TabsTrigger value="itr" className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider">Tax Export</TabsTrigger>
        </TabsList>

        <TabsContent value="sales">
          <ReportTable<SalesTransaction>
            columns={[
              { key: 'date', label: 'Date', render: (s) => <span className="text-[10px] font-bold text-muted-foreground">{new Date(s.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span> },
              { key: 'invoice', label: 'Invoice ID', render: (s) => <span className="text-xs font-bold text-foreground font-mono">{s.invoice_number}</span> },
              { key: 'customer', label: 'Customer', render: (s) => <span className="text-xs font-medium text-muted-foreground">{s.customer_name || 'Walk-in Customer'}</span> },
              { key: 'mode', label: 'Mode', render: (s) => <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-muted text-muted-foreground">{s.mode}</span> },
              { key: 'einvoice', label: 'E-Invoice', render: (s) => s.mode !== 'GST Bill'
                ? <span className="text-[10px] text-muted-foreground">—</span>
                : s.irn
                  ? <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-primary/10 border border-primary/20 text-primary">IRN ✓</span>
                  : s.irn_requested
                    ? <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400">Requested</span>
                    : <Button variant="ghost" size="sm" disabled={irnBusy === s.id} onClick={() => openIrnDialog(s)} className="h-7 px-2 text-[10px] font-bold text-primary hover:bg-primary/10 rounded-lg">
                        {irnBusy === s.id ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <FileCheck2 className="h-3 w-3 mr-1" />}Gen
                      </Button> },
              { key: 'ewaybill', label: 'E-Way Bill', render: (s) => s.ewaybill ? (
                <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-primary/10 border border-primary/20 text-primary">{s.ewaybill}</span>
              ) : s.mode === 'GST Bill' ? (
                <Dialog open={ewbDialogOpen && selectedTx?.id === s.id} onOpenChange={(open) => { if (!open) setEwbDialogOpen(false) }}>
                  <DialogTrigger asChild>
                    <Button variant="ghost" size="sm" onClick={() => openEwbDialog(s)} className="h-7 px-2 text-[10px] font-bold text-primary hover:bg-primary/10 rounded-lg">
                      <Truck className="h-3 w-3 mr-1" />Gen
                    </Button>
                  </DialogTrigger>
                </Dialog>
              ) : <span className="text-[10px] text-muted-foreground">—</span> },
              { key: 'amount', label: 'Amount', align: 'right', render: (s) => <span className="font-bold text-primary text-xs font-mono tabular-nums">₹{s.net_amount.toLocaleString()}</span> },
              { key: 'pdf', label: 'PDF', align: 'center', render: (s) => (
                <Button variant="ghost" size="sm" onClick={() => printInvoice(s)} className="h-7 w-7 p-0 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg" title="Print Invoice">
                  <Printer className="h-3.5 w-3.5" />
                </Button>
              ) },
              { key: 'ewb', label: '', render: (s) => s.mode === 'GST Bill' && !s.ewaybill ? (
                <Button variant="ghost" size="sm" onClick={() => openEwbDialog(s)} className="h-7 w-7 p-0 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg" title="Generate E-Way Bill">
                  <Truck className="h-3.5 w-3.5" />
                </Button>
              ) : null },
            ]}
            data={sales}
            keyExtractor={(s) => s.id}
            countLabel={`${sales.length} transactions (total capped to 200 for stability)`}
            onExport={exportSalesExcel}
            emptyIcon={ClipboardList}
            emptyTitle="No transactions recorded"
            emptyHint="Sales will appear here once invoices are created."
          />
        </TabsContent>

        <TabsContent value="gst">
          <ReportTable<GSTRecord>
            columns={[
              { key: 'period', label: 'Period', render: (g) => <span className="text-xs font-bold text-foreground">{g.period_month}/{g.period_year}</span> },
              { key: 'taxable', label: 'Taxable Value', align: 'right', render: (g) => <span className="text-xs font-medium text-muted-foreground font-mono tabular-nums">₹{g.taxable_value.toLocaleString()}</span> },
              { key: 'sgst', label: 'SGST', align: 'right', render: (g) => <span className="text-xs font-bold text-primary font-mono tabular-nums">₹{(g.sgst || 0).toLocaleString()}</span> },
              { key: 'cgst', label: 'CGST', align: 'right', render: (g) => <span className="text-xs font-bold text-primary font-mono tabular-nums">₹{(g.cgst || 0).toLocaleString()}</span> },
              { key: 'igst', label: 'IGST', align: 'right', render: (g) => <span className="text-xs font-bold text-primary font-mono tabular-nums">₹{(g.igst || 0).toLocaleString()}</span> },
              { key: 'total', label: 'Total Tax', align: 'right', render: (g) => <span className="text-xs font-bold text-primary font-mono tabular-nums">₹{g.total_gst.toLocaleString()}</span> },
              { key: 'filed', label: 'Filed On', align: 'right', render: (g) => <span className="text-[10px] font-bold text-muted-foreground">{new Date(g.created_at).toLocaleDateString()}</span> },
            ]}
            data={gstRecords}
            keyExtractor={(g) => g.id}
            countLabel={`${gstRecords.length} records (total capped to 200 for stability)`}
            onExport={exportGstExcel}
            emptyIcon={FileText}
            emptyTitle="No filing records found"
            emptyHint="GST returns you file will appear here."
          />
        </TabsContent>

        <TabsContent value="tds">
          <ReportTable<TDSRecord>
            columns={[
              { key: 'date', label: 'Date', render: (t) => <span className="text-[10px] font-bold text-muted-foreground">{new Date(t.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</span> },
              { key: 'deductee', label: 'Deductee', render: (t) => <span className="text-xs font-bold text-foreground">{t.deductee_name}</span> },
              { key: 'section', label: 'Section', render: (t) => <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400">{t.section}</span> },
              { key: 'rate', label: 'Rate', render: (t) => <span className="text-xs font-medium text-muted-foreground">{t.rate}%</span> },
              { key: 'taxable', label: 'Taxable Value', align: 'right', render: (t) => <span className="text-xs font-medium text-muted-foreground font-mono tabular-nums">₹{t.taxable_amount.toLocaleString()}</span> },
              { key: 'amount', label: 'TDS Amount', align: 'right', render: (t) => <span className="text-xs font-bold text-amber-600 dark:text-amber-400 font-mono tabular-nums">₹{t.tds_amount.toLocaleString()}</span> },
              { key: 'pan', label: 'PAN', render: (t) => <span className="text-[10px] font-mono font-bold text-muted-foreground">{t.deductee_pan || '—'}</span> },
              { key: 'status', label: 'Status', align: 'right', render: (t) => (
                <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${t.filed_in_return ? 'bg-primary/10 border border-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`}>{t.filed_in_return === null ? 'Recorded' : t.filed_in_return ? 'Filed' : 'Pending'}</span>
              ) },
            ]}
            data={tdsRecords}
            keyExtractor={(t) => t.id}
            countLabel={`${tdsRecords.length} records (total capped to 200 for stability)`}
            onExport={exportTdsExcel}
            emptyIcon={Landmark}
            emptyTitle="No TDS records found"
            emptyHint="TDS deductions will appear here once recorded."
          />
        </TabsContent>

        <TabsContent value="purchases">
          <ReportTable<PurchaseTransaction>
            columns={[
              { key: 'date', label: 'Date', render: (p) => <span className="text-[10px] font-bold text-muted-foreground">{new Date(p.transaction_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</span> },
              { key: 'supplier', label: 'Supplier', render: (p) => (
                <Link href={`/purchase/${p.id}`} className="inline-flex items-center gap-1.5 text-primary hover:text-primary/90 underline decoration-primary/20 hover:decoration-primary/45 underline-offset-2 transition-all">
                  {p.supplier_name}<ExternalLink className="h-3 w-3" />
                </Link>
              ) },
              { key: 'amount', label: 'Amount', align: 'right', render: (p) => <span className="text-xs font-medium text-muted-foreground font-mono tabular-nums">₹{p.total_amount.toLocaleString()}</span> },
              { key: 'section', label: 'TDS Section', render: (p) => p.tds_section ? (
                <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400">{p.tds_section}</span>
              ) : <span className="text-[10px] text-muted-foreground">—</span> },
              { key: 'tds', label: 'TDS Amount', align: 'right', render: (p) => <span className="text-xs font-bold text-amber-600 dark:text-amber-400 font-mono tabular-nums">{p.tds_deducted ? `₹${p.tds_amount.toLocaleString()}` : '—'}</span> },
              { key: 'net', label: 'Net Paid', align: 'right', render: (p) => <span className="font-bold text-primary text-xs font-mono tabular-nums">₹{(p.total_amount - (p.tds_deducted ? p.tds_amount : 0)).toLocaleString()}</span> },
            ]}
            data={purchases}
            keyExtractor={(p) => p.id}
            countLabel={`${purchases.length} records (total capped to 200 for stability)`}
            onExport={exportPurchaseExcel}
            emptyIcon={Package}
            emptyTitle="No purchase records found"
            emptyHint="Purchases will appear here once recorded."
          />
        </TabsContent>

<TabsContent value="itr">
          <Card className="border-border rounded-lg bg-background overflow-hidden p-8">
            <div className="flex flex-col items-center text-center max-w-sm mx-auto space-y-6">
              <div className="h-16 w-16 bg-muted rounded-lg flex items-center justify-center text-muted-foreground">
                <FileText className="h-8 w-8" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-foreground">Tax Export</h2>
                <p className="text-[11px] text-muted-foreground font-medium leading-relaxed">
                  Download formatted summaries for ITR filing.
                </p>
              </div>
              <div className="grid grid-cols-2 w-full gap-2">
                <Button onClick={() => handleComingSoon('PDF')} className="rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold h-10 text-[10px] uppercase tracking-widest">
                  PDF Export
                </Button>
                <Button variant="outline" onClick={() => handleComingSoon('Excel')} className="rounded-lg border-border font-bold h-10 text-[10px] uppercase tracking-widest text-muted-foreground">
                  XLSX Export
                </Button>
              </div>
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={!!irnGenTx} onOpenChange={(open) => { if (!open) setIrnGenTx(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-primary" />
              Generate IRN
            </DialogTitle>
          </DialogHeader>
          {irnGenTx && (
            <div className="space-y-3">
              <div className="bg-muted/50 border border-border rounded-lg p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Invoice</p>
                <p className="text-sm font-bold text-foreground font-mono">{irnGenTx.invoice_number}</p>
                <p className="text-xs text-muted-foreground">{irnGenTx.customer_name}</p>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Records the e-invoice request for this invoice, with the buyer address the GST
                portal mandates and Bepara does not keep.
              </p>
              <p className="text-xs text-amber-600 dark:text-amber-400 leading-relaxed">
                The GST portal connection is not configured, so this records the request — it does
                not issue an IRN. An IRN appears here once the portal connection is live.
              </p>
              <Input
                value={buyerAddr1}
                onChange={(e) => setBuyerAddr1(e.target.value)}
                className="h-9 rounded-lg border-border text-xs font-medium"
                placeholder="Buyer address *"
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={buyerLoc}
                  onChange={(e) => setBuyerLoc(e.target.value)}
                  className="h-9 rounded-lg border-border text-xs font-medium"
                  placeholder="Buyer city *"
                />
                <Input
                  value={buyerPin}
                  onChange={(e) => setBuyerPin(e.target.value)}
                  className="h-9 rounded-lg border-border text-xs font-medium"
                  placeholder="Buyer PIN (optional)"
                  inputMode="numeric"
                  maxLength={6}
                />
              </div>
              <Button
                onClick={() => callEinvoice(irnGenTx)}
                disabled={irnBusy === irnGenTx.id}
                className="w-full h-10 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
              >
                {irnBusy === irnGenTx.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Record e-invoice request'}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={ewbDialogOpen && !!selectedTx} onOpenChange={setEwbDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Truck className="h-4 w-4 text-primary" />
              Generate E-Way Bill
            </DialogTitle>
          </DialogHeader>
          {selectedTx && (
            <div className="space-y-3">
              <div className="bg-muted/50 border border-border rounded-lg p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Invoice</p>
                <p className="text-sm font-bold text-foreground font-mono">{selectedTx.invoice_number}</p>
                <p className="text-xs text-muted-foreground">{selectedTx.customer_name}</p>
              </div>
              <div className="space-y-2">
                <Input
                  value={ewbVehicleNumber}
                  onChange={(e) => setEwbVehicleNumber(e.target.value.toUpperCase())}
                  className="h-10 rounded-lg border-border text-sm font-medium"
                  placeholder="Vehicle Number *"
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={ewbVehicleType}
                    onChange={(e) => setEwbVehicleType(e.target.value)}
                    className="h-10 rounded-lg border-border text-sm font-medium"
                    placeholder="Vehicle Type"
                  />
                  <Input
                    value={ewbDistance}
                    onChange={(e) => setEwbDistance(e.target.value)}
                    className="h-10 rounded-lg border-border text-sm font-medium"
                    placeholder="Distance (km)"
                    type="text"
                    inputMode="numeric"
                  />
                </div>
                <Input
                  value={ewbFromAddress}
                  onChange={(e) => setEwbFromAddress(e.target.value)}
                  className="h-10 rounded-lg border-border text-sm font-medium"
                  placeholder="From address"
                />
                <Input
                  value={ewbToAddress}
                  onChange={(e) => setEwbToAddress(e.target.value)}
                  className="h-10 rounded-lg border-border text-sm font-medium"
                  placeholder="To address"
                />
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Saved against this invoice. The GST portal connection is not configured, so this
                records the e-way bill here rather than filing it with the GSTN.
              </p>
              <Button
                onClick={generateEwayBill}
                disabled={ewbGenerating || !ewbVehicleNumber}
                className="w-full h-11 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
              >
                {ewbGenerating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <div className="flex items-center gap-2">
                    <Truck className="h-4 w-4 text-primary-foreground" />
                    Generate E-Way Bill
                  </div>
                )}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
