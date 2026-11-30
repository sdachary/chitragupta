'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getApiUrl } from '@/lib/utils'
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

interface SalesTransaction {
  id: string
  invoice_number: string
  customer_name: string | null
  customer_gstin?: string | null
  customer_pan?: string | null
  customer_phone?: string | null
  mode: string
  total_amount?: number
  tax_amount?: number
  sgst_amount?: number
  cgst_amount?: number
  igst_amount?: number
  net_amount: number
  irn: string | null
  acknum: string | null
  ewaybill: string | null
  created_at: string
  transporter_name?: string | null
  vehicle_number?: string | null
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
  sales_transactions?: { invoice_number: string } | null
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
  filed_in_return: boolean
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

export default function ReportsPage() {
  const [sales, setSales] = useState<SalesTransaction[]>([])
  const [gstRecords, setGstRecords] = useState<GSTRecord[]>([])
  const [tdsRecords, setTdsRecords] = useState<TDSRecord[]>([])
  const [purchases, setPurchases] = useState<PurchaseTransaction[]>([])
  const [loading, setLoading] = useState(true)
  const [ewbDialogOpen, setEwbDialogOpen] = useState(false)
  const [selectedTx, setSelectedTx] = useState<SalesTransaction | null>(null)
  const [ewbTransporterName, setEwbTransporterName] = useState('')
  const [ewbVehicleNumber, setEwbVehicleNumber] = useState('')
  const [ewbVehicleType, setEwbVehicleType] = useState('')
  const [ewbDistance, setEwbDistance] = useState('')
  const [ewbDocNumber, setEwbDocNumber] = useState('')
  const [ewbDocDate, setEwbDocDate] = useState('')
  const [ewbGenerating, setEwbGenerating] = useState(false)
  const [irnBusy, setIrnBusy] = useState<string | null>(null)
  const [irnCancelTx, setIrnCancelTx] = useState<SalesTransaction | null>(null)
  const [irnGenTx, setIrnGenTx] = useState<SalesTransaction | null>(null)
  const [cnlRsn, setCnlRsn] = useState('2')
  // The taxpayer's e-invoice portal login. NIC authenticates per GSTIN, so no
  // server-wide credential exists — collected per use, kept in memory only,
  // never written anywhere. Shared by the IRN and e-way bill dialogs.
  const [gspUsername, setGspUsername] = useState('')
  const [gspPassword, setGspPassword] = useState('')
  // Buyer master data does not exist in Bepara; NIC mandates a buyer address.
  const [buyerAddr1, setBuyerAddr1] = useState('')
  const [buyerLoc, setBuyerLoc] = useState('')
  const [buyerPin, setBuyerPin] = useState('')
  const [profile, setProfile] = useState<Record<string, string> | null>(null)
  const supabase = useMemo(() => createClient(), [])

  useEffect(() => {
    async function fetchReports() {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        const [salesRes, gstRes, tdsRes, purchasesRes, profileRes] = await Promise.all([
          supabase.from('sales_transactions').select('*', { count: 'exact' }).range(0, 199).order('created_at', { ascending: false }),
          supabase.from('gst_records').select('*, sales_transactions(invoice_number)', { count: 'exact' }).range(0, 199).order('created_at', { ascending: false }),
          supabase.from('tds_records').select('*', { count: 'exact' }).range(0, 199).order('created_at', { ascending: false }),
          supabase.from('purchase_transactions').select('*', { count: 'exact' }).range(0, 199).order('transaction_date', { ascending: false }),
          user ? supabase.from('merchant_profile').select('shop_name, owner_name, gstin, address').eq('auth_user_id', user.id).single() : Promise.resolve({ data: null }),
        ])

        setSales(salesRes.data || [])
        setGstRecords(gstRes.data || [])
        setTdsRecords(tdsRes.data || [])
        setPurchases(purchasesRes.data || [])
        setProfile(profileRes.data || null)
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch reports:', error)
      } finally {
        setLoading(false)
      }
    }
    fetchReports()
  }, [supabase])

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
      Status: r.filed_in_return ? 'Filed' : 'Pending',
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
      customer_pan: sale.customer_pan || undefined,
      mode: sale.mode,
      items: [],
      total_amount: sale.total_amount || 0,
      tax_amount: sale.tax_amount || 0,
      sgst_amount: sale.sgst_amount || 0,
      cgst_amount: sale.cgst_amount || 0,
      igst_amount: sale.igst_amount || 0,
      net_amount: sale.net_amount || 0,
      irn: sale.irn || undefined,
      acknum: sale.acknum || undefined,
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
    setEwbTransporterName(tx.transporter_name || '')
    setEwbVehicleNumber(tx.vehicle_number || '')
    setEwbVehicleType('')
    setEwbDistance('')
    setEwbDocNumber('')
    setEwbDocDate('')
    setEwbDialogOpen(true)
  }

  const generateEwayBill = async () => {
    if (!selectedTx) return
    if (!ewbVehicleNumber) {
      toast.error('Vehicle number is required')
      return
    }

    setEwbGenerating(true)
    const { data: { session } } = await supabase.auth.getSession()

    try {
      const response = await fetch(getApiUrl('/ewaybill'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          transaction_id: selectedTx.id,
          action: 'generate',
          transporter_name: ewbTransporterName,
          vehicle_number: ewbVehicleNumber,
          vehicle_type: ewbVehicleType,
          distance_km: parseInt(ewbDistance) || 0,
          transporter_doc_number: ewbDocNumber,
          transporter_doc_date: ewbDocDate,
          gsp_username: gspUsername,
          gsp_password: gspPassword,
        })
      })

      const result = await response.json()
      if (result.error) throw new Error(result.error)

      toast.success(`E-Way Bill ${result.ewb_no} generated`)
      setEwbDialogOpen(false)
      // Refresh sales data (capped, with skeleton on refresh via inline spinner kept)
      const { data } = await supabase.from('sales_transactions').select('*').range(0, 199).order('created_at', { ascending: false })
      setSales(data || [])
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to generate E-Way Bill'
      toast.error(message)
    } finally {
      setEwbGenerating(false)
    }
  }

  // The /einvoice route has existed with no way to reach it from the UI, so an
  // invoice could show "Pending" forever. Beta like the e-way bill, so the same
  // honest 503 copy applies — see docs/AUDIT_REPORT.md.
  const refreshSales = useCallback(async () => {
    const { data } = await supabase.from('sales_transactions').select('*').range(0, 199).order('created_at', { ascending: false })
    setSales(data || [])
  }, [supabase])

  const callEinvoice = async (tx: SalesTransaction, action: 'generate_irn' | 'cancel_irn', extra: Record<string, string> = {}) => {
    setIrnBusy(tx.id)
    const { data: { session } } = await supabase.auth.getSession()
    try {
      const response = await fetch(getApiUrl('/einvoice'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
        body: JSON.stringify({ transaction_id: tx.id, action, ...(action === 'cancel_irn' ? { irn: tx.irn } : {}), ...extra }),
      })
      const result = await response.json()
      if (result.error) throw new Error(result.error)
      toast.success(action === 'generate_irn' ? `IRN generated for ${tx.invoice_number}` : `IRN cancelled for ${tx.invoice_number}`)
      setIrnCancelTx(null)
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
                  ? <button
                      type="button"
                      onClick={() => setIrnCancelTx(s)}
                      title="Cancel this IRN"
                      className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-primary/10 border border-primary/20 text-primary hover:bg-rose-500/10 hover:border-rose-500/20 hover:text-rose-600"
                    >IRN ✓</button>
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
                <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${t.filed_in_return ? 'bg-primary/10 border border-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`}>{t.filed_in_return ? 'Filed' : 'Pending'}</span>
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
                Registers this invoice with the GST portal. Needs your e-invoice portal login
                (used once for this request, never stored) and the buyer address, which the
                portal mandates and Bepara does not keep.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={gspUsername}
                  onChange={(e) => setGspUsername(e.target.value)}
                  className="h-9 rounded-lg border-border text-xs font-medium"
                  placeholder="Portal username"
                  autoComplete="off"
                />
                <Input
                  type="password"
                  value={gspPassword}
                  onChange={(e) => setGspPassword(e.target.value)}
                  className="h-9 rounded-lg border-border text-xs font-medium"
                  placeholder="Password"
                  autoComplete="off"
                />
              </div>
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
                onClick={() => callEinvoice(irnGenTx, 'generate_irn', {
                  gsp_username: gspUsername, gsp_password: gspPassword,
                  buyer_addr1: buyerAddr1, buyer_loc: buyerLoc, buyer_pin: buyerPin,
                })}
                disabled={irnBusy === irnGenTx.id}
                className="w-full h-10 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
              >
                {irnBusy === irnGenTx.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Register with GST portal'}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!irnCancelTx} onOpenChange={(open) => { if (!open) setIrnCancelTx(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-rose-600" />
              Cancel IRN
            </DialogTitle>
          </DialogHeader>
          {irnCancelTx && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground leading-relaxed">
                Cancelling the IRN for{' '}
                <span className="font-bold text-foreground font-mono">{irnCancelTx.invoice_number}</span> cannot be undone.
                If this invoice is already reported in a GSTR-1 return, issue a credit note instead of cancelling.
              </p>
              <div className="bg-muted/50 border border-border rounded-lg p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">IRN</p>
                <p className="text-xs text-foreground font-mono break-all">{irnCancelTx.irn}</p>
              </div>
              <div className="space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">E-invoice portal login (used once, never stored)</p>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={gspUsername}
                    onChange={(e) => setGspUsername(e.target.value)}
                    className="h-9 rounded-lg border-border text-xs font-medium"
                    placeholder="Portal username"
                    autoComplete="off"
                  />
                  <Input
                    type="password"
                    value={gspPassword}
                    onChange={(e) => setGspPassword(e.target.value)}
                    className="h-9 rounded-lg border-border text-xs font-medium"
                    placeholder="Password"
                    autoComplete="off"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Reason (required by GST portal)</p>
                <select
                  value={cnlRsn}
                  onChange={(e) => setCnlRsn(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-muted/20 px-2 text-xs font-medium"
                >
                  <option value="1">Duplicate invoice</option>
                  <option value="2">Data entry mistake</option>
                  <option value="3">Order cancelled</option>
                  <option value="4">Other</option>
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setIrnCancelTx(null)} className="h-9">Keep it</Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={irnBusy === irnCancelTx.id}
                  onClick={() => callEinvoice(irnCancelTx, 'cancel_irn', { gsp_username: gspUsername, gsp_password: gspPassword, cnl_rsn: cnlRsn })}
                  className="h-9"
                >
                  {irnBusy === irnCancelTx.id && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                  Cancel IRN
                </Button>
              </div>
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
                  value={ewbTransporterName}
                  onChange={(e) => setEwbTransporterName(e.target.value)}
                  className="h-10 rounded-lg border-border text-sm font-medium"
                  placeholder="Transporter Name"
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={ewbDocNumber}
                    onChange={(e) => setEwbDocNumber(e.target.value)}
                    className="h-10 rounded-lg border-border text-sm font-medium"
                    placeholder="Doc Number"
                  />
                  <Input
                    type="date"
                    value={ewbDocDate}
                    onChange={(e) => setEwbDocDate(e.target.value)}
                    className="h-10 rounded-lg border-border text-sm font-medium"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={gspUsername}
                    onChange={(e) => setGspUsername(e.target.value)}
                    className="h-10 rounded-lg border-border text-sm font-medium"
                    placeholder="Portal username"
                    autoComplete="off"
                  />
                  <Input
                    type="password"
                    value={gspPassword}
                    onChange={(e) => setGspPassword(e.target.value)}
                    className="h-10 rounded-lg border-border text-sm font-medium"
                    placeholder="Password"
                    autoComplete="off"
                  />
                </div>
              </div>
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
