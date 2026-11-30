'use client'

import { useState, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getApiUrl } from '@/lib/utils'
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

export default function BackupPage() {
  const supabase = useMemo(() => createClient(), [])
  const [exporting, setExporting] = useState(false)
  const [, setProfile] = useState<Record<string, unknown> | null>(null)
  const [salesData, setSalesData] = useState<Record<string, unknown>[]>([])
  const [stockData, setStockData] = useState<Record<string, unknown>[]>([])
  const [partiesData, setPartiesData] = useState<Record<string, unknown>[]>([])
  const [purchaseData, setPurchaseData] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchPreview() {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return

        const [
          { data: profile },
          { data: sales },
          { data: stock },
          { data: parties },
          { data: purchases },
        ] = await Promise.all([
          supabase.from('merchant_profile').select('shop_name, owner_name, email, gstin').eq('auth_user_id', user.id).single(),
          supabase.from('sales_transactions').select('id, invoice_number, mode, net_amount, created_at').order('created_at', { ascending: false }).range(0, 199),
          supabase.from('stock').select('*').range(0, 199),
          supabase.from('parties').select('*').range(0, 199),
          supabase.from('purchase_transactions').select('*').order('transaction_date', { ascending: false }).range(0, 199),
        ])

        setProfile(profile)
        setSalesData(sales || [])
        setStockData(stock || [])
        setPartiesData(parties || [])
        setPurchaseData(purchases || [])
      } catch (err) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to load preview:', err)
      } finally {
        setLoading(false)
      }
    }
    fetchPreview()
  }, [supabase])

  async function exportFullBackup() {
    setExporting(true)
    const { data: { session } } = await supabase.auth.getSession()

    try {
      const response = await fetch(getApiUrl('/export'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ format: 'json' }),
      })

      const result = await response.json()
      if (result.error) throw new Error(result.error)
      if (!result.data) throw new Error('No data returned')

      exportJSON(result.data, `chitragupta_backup_${new Date().toISOString().split('T')[0]}`)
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
    const { data } = await supabase.from('sales_transactions').select('*').order('created_at', { ascending: false }).range(0, 199)
    if (!data?.length) { toast.error('No sales data'); return }
    exportExcel(data.map((r: { created_at: string; invoice_number: string; customer_name?: string | null; mode?: string; net_amount?: number; tax_amount?: number; customer_gstin?: string | null; irn?: string | null; ewaybill?: string | null }) => ({
      Date: new Date(r.created_at).toLocaleDateString('en-IN'),
      Invoice: r.invoice_number,
      Customer: r.customer_name || 'Walk-in',
      Mode: r.mode,
      Amount: r.net_amount,
      'Tax Amount': r.tax_amount,
      GSTIN: r.customer_gstin || '',
      IRN: r.irn || '',
      'E-Way Bill': r.ewaybill || '',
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
