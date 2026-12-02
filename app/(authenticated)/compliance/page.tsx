'use client'

import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api-client'
import { Loader2, FileText, CheckCircle, XCircle, Clock, Truck, RefreshCw, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/ui/page-header'
import { toast } from 'sonner'
import { format } from 'date-fns'

interface EInvoice {
  id: string
  transaction_id: string
  // The number of the bill this request belongs to. It is the bill's own
  // number — the API no longer invents one.
  invoice_number: string | null
  irn: string | null
  ack_no: string | null
  ack_date: string | null
  signed_qr_code: string | null
  // 'requested' = the request is recorded, the portal has not answered yet.
  // 'generated' = the portal issued the IRN.
  status: 'requested' | 'generated' | 'cancelled' | 'failed'
  last_error: string | null
  created_at: string
}

interface EWaybill {
  id: string
  transaction_id: string
  invoice_number: string | null
  // The number the portal issued. Empty until it does.
  ewaybill_number: string | null
  generated_date: string | null
  valid_from: string | null
  valid_until: string | null
  status: 'requested' | 'active' | 'cancelled' | 'expired' | 'failed'
  cancelled_at: string | null
  last_error: string | null
  created_at: string
}

interface EinvoiceFilters {
  status: string
}

interface EwaybillFilters {
  status: string
}

const EINVOICE_STATUS_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'generated', label: 'IRN issued' },
  { value: 'requested', label: 'Requested' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'failed', label: 'Failed' },
]

const EWAYBILL_STATUS_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'requested', label: 'Requested' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'failed', label: 'Failed' },
  { value: 'expired', label: 'Expired' },
]

export default function CompliancePage() {
  const [einvoices, setEinvoices] = useState<EInvoice[]>([])
  const [ewaybills, setEwaybills] = useState<EWaybill[]>([])
  const [einvoiceLoading, setEinvoiceLoading] = useState(true)
  const [ewaybillLoading, setEwaybillLoading] = useState(true)
  const [einvoiceFilters, setEinvoiceFilters] = useState<EinvoiceFilters>({ status: 'all' })
  const [ewaybillFilters, setEwaybillFilters] = useState<EwaybillFilters>({ status: 'all' })
  const [activeTab, setActiveTab] = useState<'einvoice' | 'ewaybill'>('einvoice')
  const [actionLoading, setActionLoading] = useState<string | null>(null)

  const fetchEinvoices = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (einvoiceFilters.status !== 'all') params.append('status', einvoiceFilters.status)
      const data = await api.get<{ einvoices: EInvoice[] }>(`/einvoices?${params.toString()}`)
      setEinvoices(data.einvoices || [])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch e-invoices:', err)
      toast.error('Failed to load e-invoices')
    } finally {
      setEinvoiceLoading(false)
    }
  }, [einvoiceFilters])

  const fetchEwaybills = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (ewaybillFilters.status !== 'all') params.append('status', ewaybillFilters.status)
      const data = await api.get<{ ewaybills: EWaybill[] }>(`/ewaybills?${params.toString()}`)
      setEwaybills(data.ewaybills || [])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch e-waybills:', err)
      toast.error('Failed to load e-waybills')
    } finally {
      setEwaybillLoading(false)
    }
  }, [ewaybillFilters])

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!cancelled) await fetchEinvoices()
    }
    load()
    return () => { cancelled = true }
  }, [fetchEinvoices])

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!cancelled) await fetchEwaybills()
    }
    load()
    return () => { cancelled = true }
  }, [fetchEwaybills])

  const handleEinvoiceAction = async (inv: EInvoice, action: 'cancel' | 'regenerate') => {
    setActionLoading(inv.id)
    try {
      if (action === 'cancel') {
        // Cancelling an IRN means telling the GST portal: until the portal has
        // cancelled it, the IRN is still live. The API refuses to mark it
        // cancelled on its own, and says so when the portal is not connected.
        await api.post(`/einvoices/${inv.id}/cancel`, { reason: 'Cancelled by the merchant' })
        toast.success('The IRN was cancelled on the GST portal.')
      } else {
        // Asking again for the same invoice re-uses the request row, so no
        // second "requested" row is left behind.
        const res = await api.post<{ irn: string | null; message?: string }>(
          `/transactions/${inv.transaction_id}/e-invoice`,
          {},
        )
        toast.info(res?.irn ? `IRN ${res.irn} issued.` : res?.message || 'The request has been recorded.')
      }
      await Promise.all([fetchEinvoices(), fetchEwaybills()])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error(`Failed to ${action} e-invoice:`, err)
      toast.error(err instanceof Error ? err.message : `Failed to ${action}`)
    } finally {
      setActionLoading(null)
    }
  }

  const handleEwaybillAction = async (wb: EWaybill, action: 'cancel' | 'regenerate') => {
    setActionLoading(wb.id)
    try {
      if (action === 'cancel') {
        // Cancelling an e-way bill also means telling the GST portal. That
        // route does not exist yet, so the page says the truth instead of
        // pretending.
        toast.info('Cancelling an e-way bill needs the GST portal, which is not connected yet.')
      } else {
        const res = await api.post<{ ewaybill_number: string | null; message?: string }>(
          `/transactions/${wb.transaction_id}/e-waybill`,
          {},
        )
        toast.info(
          res?.ewaybill_number
            ? `E-way bill ${res.ewaybill_number} issued.`
            : res?.message || 'The request has been recorded.',
        )
        await fetchEwaybills()
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error(`Failed to ${action} e-waybill:`, err)
      toast.error(err instanceof Error ? err.message : `Failed to ${action}`)
    } finally {
      setActionLoading(null)
    }
  }

  const getEinvoiceStatusColor = (status: string) => {
    switch (status) {
      case 'generated': return 'text-green-600 bg-green-100'
      case 'cancelled': return 'text-red-600 bg-red-100'
      case 'failed': return 'text-yellow-600 bg-yellow-100'
      default: return 'text-muted-foreground bg-muted'
    }
  }

  const getEwaybillStatusColor = (status: string) => {
    switch (status) {
      case 'active': return 'text-green-600 bg-green-100'
      case 'cancelled': return 'text-red-600 bg-red-100'
      case 'failed': return 'text-yellow-600 bg-yellow-100'
      default: return 'text-muted-foreground bg-muted'
    }
  }

  const getEinvoiceStatusIcon = (status: string) => {
    switch (status) {
      case 'generated': return <CheckCircle className="h-4 w-4" />
      case 'cancelled': return <XCircle className="h-4 w-4" />
      case 'failed': return <AlertCircle className="h-4 w-4" />
      default: return <FileText className="h-4 w-4" />
    }
  }

  const getEwaybillStatusIcon = (status: string) => {
    switch (status) {
      case 'active': return <Truck className="h-4 w-4" />
      case 'cancelled': return <XCircle className="h-4 w-4" />
      case 'failed': return <AlertCircle className="h-4 w-4" />
      case 'expired': return <Clock className="h-4 w-4" />
      default: return <FileText className="h-4 w-4" />
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="E-Invoice & E-Way Bill"
        description="Manage GST e-invoices and e-way bills for your transactions."
      />

      <Tabs value={activeTab} onValueChange={(value: string) => setActiveTab(value as 'einvoice' | 'ewaybill')} className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="einvoice">E-Invoice (IRN)</TabsTrigger>
          <TabsTrigger value="ewaybill">E-Way Bill</TabsTrigger>
        </TabsList>

        {/* E-Invoice Tab */}
        <TabsContent value="einvoice" className="space-y-4">
          {/* Filters */}
          <Card>
            <CardContent className="pt-6">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-muted-foreground">Filter:</span>
                </div>
                <div className="w-40">
                  <Select value={einvoiceFilters.status} onValueChange={(value) => setEinvoiceFilters({ ...einvoiceFilters, status: value })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      {EINVOICE_STATUS_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button variant="outline" size="sm" onClick={() => setEinvoiceFilters({ status: 'all' })}>Clear</Button>
              </div>
            </CardContent>
          </Card>

          {/* E-Invoice List */}
          <Card>
            <CardHeader>
              <CardTitle>E-Invoices</CardTitle>
              <CardDescription>{einvoices.length} invoice(s)</CardDescription>
            </CardHeader>
            <CardContent>
              {einvoiceLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                </div>
              ) : einvoices.length === 0 ? (
                <div className="text-center py-12">
                  <FileText className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
                  <p className="text-muted-foreground">No e-invoices yet</p>
                  <p className="text-sm text-muted-foreground/70 mt-1">Generate e-invoices from the transaction/invoice screen</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {einvoices.map((inv) => (
                    <div key={inv.id} className="flex items-center justify-between p-4 border rounded-lg hover:bg-accent/50 transition-colors">
                      <div className="flex items-center gap-4 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                          <FileText className="h-5 w-5 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-medium truncate">Invoice: {inv.invoice_number || '&mdash;'}</h4>
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${getEinvoiceStatusColor(inv.status)}`}>
                              {getEinvoiceStatusIcon(inv.status)}
                              {inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}
                            </span>
                          </div>
                          <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1 flex-wrap">
                            <span className="font-mono text-xs">IRN: {inv.irn || '&mdash;'}</span>
                            <span>Ack: {inv.ack_no || '&mdash;'}</span>
                            <span>{format(new Date(inv.created_at), 'MMM d, yyyy HH:mm')}</span>
                          </div>
                          {inv.signed_qr_code && (
                            <div className="mt-2 flex items-center gap-2">
                              <span className="text-xs text-muted-foreground">Signed QR Code available</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Button variant="ghost" size="icon" onClick={() => handleEinvoiceAction(inv, 'regenerate')} disabled={actionLoading === inv.id} title="Ask the GST portal again">
                          <RefreshCw className="h-4 w-4" />
                        </Button>
                        {inv.status === 'generated' && (
                          <Button variant="outline" size="sm" onClick={() => handleEinvoiceAction(inv, 'cancel')} disabled={actionLoading === inv.id} className="text-destructive border-destructive/50 hover:bg-destructive/10">
                            <XCircle className="h-4 w-4 mr-1" />
                            Cancel
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* E-Way Bill Tab */}
        <TabsContent value="ewaybill" className="space-y-4">
          {/* Filters */}
          <Card>
            <CardContent className="pt-6">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-muted-foreground">Filter:</span>
                </div>
                <div className="w-40">
                  <Select value={ewaybillFilters.status} onValueChange={(value) => setEwaybillFilters({ ...ewaybillFilters, status: value })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      {EWAYBILL_STATUS_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button variant="outline" size="sm" onClick={() => setEwaybillFilters({ status: 'all' })}>Clear</Button>
              </div>
            </CardContent>
          </Card>

          {/* E-Way Bill List */}
          <Card>
            <CardHeader>
              <CardTitle>E-Way Bills</CardTitle>
              <CardDescription>{ewaybills.length} waybill(s)</CardDescription>
            </CardHeader>
            <CardContent>
              {ewaybillLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                </div>
              ) : ewaybills.length === 0 ? (
                <div className="text-center py-12">
                  <Truck className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
                  <p className="text-muted-foreground">No e-way bills yet</p>
                  <p className="text-sm text-muted-foreground/70 mt-1">Generate e-way bills from the transaction/invoice screen</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {ewaybills.map((wb) => (
                    <div key={wb.id} className="flex items-center justify-between p-4 border rounded-lg hover:bg-accent/50 transition-colors">
                      <div className="flex items-center gap-4 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                          <Truck className="h-5 w-5 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-medium truncate">Invoice: {wb.invoice_number || '&mdash;'}</h4>
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${getEwaybillStatusColor(wb.status)}`}>
                              {getEwaybillStatusIcon(wb.status)}
                              {wb.status.charAt(0).toUpperCase() + wb.status.slice(1)}
                            </span>
                          </div>
                          <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1 flex-wrap">
                            <span className="font-mono text-xs">EWB No: {wb.ewaybill_number || '&mdash;'}</span>
                            <span>Generated: {wb.generated_date ? format(new Date(wb.generated_date), 'MMM d, yyyy') : '&mdash;'}</span>
                            <span>Valid Until: {wb.valid_until ? format(new Date(wb.valid_until), 'MMM d, yyyy') : '&mdash;'}</span>
                            <span>Created: {format(new Date(wb.created_at), 'MMM d, yyyy HH:mm')}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Button variant="ghost" size="icon" onClick={() => handleEwaybillAction(wb, 'regenerate')} disabled={actionLoading === wb.id} title="Ask the GST portal again">
                          <RefreshCw className="h-4 w-4" />
                        </Button>
                        {wb.status === 'active' && (
                          <Button variant="outline" size="sm" onClick={() => handleEwaybillAction(wb, 'cancel')} disabled={actionLoading === wb.id} className="text-destructive border-destructive/50 hover:bg-destructive/10">
                            <XCircle className="h-4 w-4 mr-1" />
                            Cancel
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}