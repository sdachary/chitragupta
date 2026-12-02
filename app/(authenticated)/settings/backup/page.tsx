'use client'

import { useState, useEffect } from 'react'
import { api, fetchWithAuth } from '@/lib/api-client'
import { exportExcel, exportJSON } from '@/lib/export'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  Download,
  Database,
  Loader2,
  FileSpreadsheet,
  FileJson,
  FileText,
  Cloud,
  Shield,
} from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/ui/page-header'

interface LiveTxn {
  id: string
  description: string | null
  customer_name: string | null
  customer_gstin: string | null
  amount: number | null
  amount_paise: number | null
  cgst_amount: number | null
  sgst_amount: number | null
  igst_amount: number | null
  invoice_type: string | null
  irn: string | null
  created_at: string
}

const rupees = (t: LiveTxn) => Number(t.amount_paise ?? Math.round(Number(t.amount || 0) * 100)) / 100

export default function BackupPage() {
  const [exporting, setExporting] = useState(false)
  const [, setProfile] = useState<Record<string, unknown> | null>(null)
  const [salesData, setSalesData] = useState<Record<string, unknown>[]>([])
  const [stockData, setStockData] = useState<Record<string, unknown>[]>([])
  const [partiesData, setPartiesData] = useState<Record<string, unknown>[]>([])
  const [purchaseData, setPurchaseData] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(true)

  // The preview reads the same API the rest of the app does. It used to read
  // PostgREST as the anon role, so every count was zero (KAN-125).
  useEffect(() => {
    async function fetchPreview() {
      try {
        const [profileRes, salesRes, stockRes, partiesRes, purchasesRes] = await Promise.all([
          api.get<{ profile: Record<string, unknown> }>('/profile'),
          api.get<{ transactions: LiveTxn[] }>('/transactions?type=income&limit=200'),
          api.get<{ stock: Record<string, unknown>[] }>('/stock'),
          api.get<{ parties: Record<string, unknown>[] }>('/parties'),
          api.get<{ transactions: LiveTxn[] }>('/transactions?type=expense&limit=200'),
        ])

        setProfile(profileRes.profile || null)
        setSalesData((salesRes.transactions || []).map((t) => ({
          Date: new Date(t.created_at).toLocaleDateString('en-IN'),
          Invoice: t.id.slice(0, 8).toUpperCase(),
          Customer: t.customer_name || 'Walk-in',
          Mode: t.invoice_type || '',
          Amount: rupees(t),
          'Tax Amount': Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0) + Number(t.igst_amount || 0),
          GSTIN: t.customer_gstin || '',
          IRN: t.irn || '',
        })))
        setStockData(stockRes.stock || [])
        setPartiesData(partiesRes.parties || [])
        setPurchaseData((purchasesRes.transactions || []).map((t) => ({
          Date: new Date(t.created_at).toLocaleDateString('en-IN'),
          Supplier: t.customer_name || '',
          Amount: rupees(t),
          Description: t.description || '',
        })))
      } catch (err) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to load preview:', err)
      } finally {
        setLoading(false)
      }
    }
    fetchPreview()
  }, [])

  async function exportFullBackup() {
    setExporting(true)

    try {
      // The live export route. The old POST /export does not exist.
      const res = await fetchWithAuth('/api/v1/users/me/export')
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()

      exportJSON(data, `chitragupta_backup_${new Date().toISOString().split('T')[0]}`)
      toast.success('Full backup downloaded')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Backup failed'
      toast.error(msg)
    } finally {
      setExporting(false)
    }
  }

  function exportTable(data: Record<string, unknown>[], label: string) {
    if (data.length === 0) {
      toast.error(`No ${label} data to export`)
      return
    }
    exportExcel(data, `chitragupta_${label.toLowerCase()}_${new Date().toISOString().split('T')[0]}`)
    toast.success(`${label} exported`)
  }

  async function exportSales() {
    const { transactions } = await api.get<{ transactions: LiveTxn[] }>('/transactions?type=income&limit=200')
    if (!transactions?.length) { toast.error('No sales data'); return }
    exportExcel(transactions.map((t) => ({
      Date: new Date(t.created_at).toLocaleDateString('en-IN'),
      Invoice: t.id.slice(0, 8).toUpperCase(),
      Customer: t.customer_name || 'Walk-in',
      Mode: t.invoice_type || '',
      Amount: rupees(t),
      'Tax Amount': Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0) + Number(t.igst_amount || 0),
      GSTIN: t.customer_gstin || '',
      IRN: t.irn || '',
    })), `sales_${new Date().toISOString().split('T')[0]}`)
    toast.success('Sales exported')
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <PageHeader
        title="Backup & Export"
        description="Export your data for safekeeping or migration."
      />

      {/* Profile card */}
      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <div className="space-y-4">
          <Card className="border-border rounded-lg bg-card p-5">
            <div className="flex items-start gap-4">
              <div className="h-12 w-12 bg-primary/10 border border-primary/20 rounded-lg flex items-center justify-center text-primary shrink-0">
                <Database className="h-6 w-6" />
              </div>
              <div className="flex-1">
                <h2 className="text-sm font-bold text-foreground">Full Data Backup</h2>
                <p className="text-xs text-muted-foreground mt-1">
                  Download all your business data — sales, purchases, stock, parties, GST/TDS records — as a single JSON file.
                </p>
                <div className="mt-3">
                  <Button
                    onClick={exportFullBackup}
                    disabled={exporting}
                    className="h-10 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
                  >
                    {exporting ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    ) : (
                      <Cloud className="h-4 w-4 mr-2 text-primary-foreground" />
                    )}
                    Download Full Backup (JSON)
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          {/* Per-table exports */}
          <h2 className="text-sm font-bold text-foreground mt-6">Quick Exports</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="border-border rounded-lg bg-card p-4 hover:bg-accent transition-colors cursor-pointer" onClick={exportSales}>
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 bg-primary/10 border border-primary/20 rounded-lg flex items-center justify-center text-primary">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div className="flex-1">
                  <p className="text-xs font-bold text-foreground">Sales Transactions</p>
                  <p className="text-[10px] text-muted-foreground">{salesData.length} records</p>
                </div>
                <Download className="h-4 w-4 text-muted-foreground" />
              </div>
            </Card>

            <Card className="border-border rounded-lg bg-card p-4 hover:bg-accent transition-colors cursor-pointer" onClick={() => exportTable(stockData, 'Stock')}>
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 bg-primary/10 border border-primary/20 rounded-lg flex items-center justify-center text-primary">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="flex-1">
                  <p className="text-xs font-bold text-foreground">Stock Inventory</p>
                  <p className="text-[10px] text-muted-foreground">{stockData.length} items</p>
                </div>
                <Download className="h-4 w-4 text-muted-foreground" />
              </div>
            </Card>

            <Card className="border-border rounded-lg bg-card p-4 hover:bg-accent transition-colors cursor-pointer" onClick={() => exportTable(partiesData, 'Parties')}>
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 bg-primary/10 border border-primary/20 rounded-lg flex items-center justify-center text-primary">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div className="flex-1">
                  <p className="text-xs font-bold text-foreground">Parties</p>
                  <p className="text-[10px] text-muted-foreground">{partiesData.length} contacts</p>
                </div>
                <Download className="h-4 w-4 text-muted-foreground" />
              </div>
            </Card>

            <Card className="border-border rounded-lg bg-card p-4 hover:bg-accent transition-colors cursor-pointer" onClick={() => exportTable(purchaseData, 'Purchases')}>
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 bg-primary/10 border border-primary/20 rounded-lg flex items-center justify-center text-primary">
                  <FileJson className="h-5 w-5" />
                </div>
                <div className="flex-1">
                  <p className="text-xs font-bold text-foreground">Purchases</p>
                  <p className="text-[10px] text-muted-foreground">{purchaseData.length} records</p>
                </div>
                <Download className="h-4 w-4 text-muted-foreground" />
              </div>
            </Card>
          </div>

          {/* Info footer */}
          <div className="p-4 bg-primary/10 border border-primary/20 rounded-lg flex items-start gap-3">
            <Shield className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-primary">Data Security</p>
              <p className="text-[10px] text-muted-foreground mt-0.5 leading-relaxed">
                All exports are generated server-side with your authentication. Data is never cached or stored — the file is downloaded directly to your device.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
