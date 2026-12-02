'use client'

import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api-client'
import { Loader2, Plus, Trash2, Edit, Clock, Calendar, FileText, X, CheckCircle, AlertCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageHeader } from '@/components/ui/page-header'
import { toast } from 'sonner'
import { format } from 'date-fns'

interface ScheduledReport {
  id: string
  name: string
  report_type: string
  cron_expression: string
  is_active: boolean
  last_generated_at: string | null
  next_run_at: string | null
  created_at: string
}

interface ReportHistory {
  id: string
  scheduled_report_id: string | null
  report_type: string
  status: 'success' | 'failed'
  file_path: string | null
  error_message: string | null
  generated_at: string
}

const REPORT_TYPES = [
  { value: 'sales_ledger', label: 'Sales Ledger' },
  { value: 'purchase_ledger', label: 'Purchase Ledger' },
  { value: 'gstr1', label: 'GSTR-1' },
  { value: 'gstr3b', label: 'GSTR-3B' },
  { value: 'tds_26q', label: 'TDS Form 26Q' },
  { value: 'tds_27q', label: 'TDS Form 27Q' },
  { value: 'profit_loss', label: 'Profit & Loss' },
  { value: 'stock_summary', label: 'Stock Summary' },
  { value: 'party_ledger', label: 'Party Ledger' },
]

const CRON_PRESETS = [
  { value: '0 9 * * *', label: 'Daily at 9:00 AM' },
  { value: '0 9 * * 1', label: 'Weekly (Monday 9:00 AM)' },
  { value: '0 9 1 * *', label: 'Monthly (1st at 9:00 AM)' },
  { value: '0 9 1 1,4,7,10 *', label: 'Quarterly (1st of Jan/Apr/Jul/Oct 9:00 AM)' },
  { value: '0 9 1 1 *', label: 'Yearly (Jan 1st 9:00 AM)' },
]

export default function ScheduledReportsPage() {
  const [reports, setReports] = useState<ScheduledReport[]>([])
  const [history, setHistory] = useState<ReportHistory[]>([])
  const [loading, setLoading] = useState(true)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [editingReport, setEditingReport] = useState<ScheduledReport | null>(null)
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Form state
  const [formData, setFormData] = useState({
    name: '',
    report_type: 'sales_ledger',
    cron_expression: '0 9 * * *',
    is_active: true,
  })

  const fetchReports = useCallback(async () => {
    try {
      // The routes are /scheduled-reports (not /reports/scheduled) — the page
      // called a path that was never registered, so it showed nothing
      // (KAN-129).
      const data = await api.get<{ reports: ScheduledReport[] }>('/scheduled-reports')
      setReports(data.reports || [])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch scheduled reports:', err)
      toast.error('Failed to load scheduled reports')
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchHistory = useCallback(async (reportId?: string) => {
    setHistoryLoading(true)
    try {
      const path = reportId ? `/scheduled-reports/${reportId}/history` : '/report-history'
      const data = await api.get<{ history: ReportHistory[] }>(path)
      setHistory(data.history || [])
      setSelectedReportId(reportId || null)
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch report history:', err)
      toast.error('Failed to load report history')
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!cancelled) await fetchReports()
    }
    load()
    return () => { cancelled = true }
  }, [fetchReports])

  const resetForm = () => {
    setFormData({
      name: '',
      report_type: 'sales_ledger',
      cron_expression: '0 9 * * *',
      is_active: true,
    })
    setEditingReport(null)
    setShowCreate(false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      if (editingReport) {
        await api.put(`/scheduled-reports/${editingReport.id}`, formData)
        toast.success('Scheduled report updated')
      } else {
        await api.post('/scheduled-reports', formData)
        toast.success('Scheduled report created')
      }
      resetForm()
      fetchReports()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to save scheduled report:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSubmitting(false)
    }
  }

  const handleEdit = (report: ScheduledReport) => {
    setFormData({
      name: report.name,
      report_type: report.report_type,
      cron_expression: report.cron_expression,
      is_active: report.is_active,
    })
    setEditingReport(report)
    setShowCreate(true)
  }

  const handleDelete = async (reportId: string) => {
    if (!confirm('Are you sure you want to delete this scheduled report?')) return
    try {
      await api.delete(`/scheduled-reports/${reportId}`)
      toast.success('Scheduled report deleted')
      fetchReports()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to delete scheduled report:', err)
      toast.error('Failed to delete')
    }
  }

  const handleToggleActive = async (report: ScheduledReport) => {
    try {
      await api.put(`/reports/scheduled/${report.id}`, { ...report, is_active: !report.is_active })
      toast.success(report.is_active ? 'Report paused' : 'Report activated')
      fetchReports()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to toggle report:', err)
      toast.error('Failed to update')
    }
  }

  const handleViewHistory = (reportId: string) => {
    fetchHistory(reportId)
  }

  const handleCloseHistory = () => {
    setSelectedReportId(null)
    setHistory([])
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <PageHeader
          title="Scheduled Reports"
          description="Automate report generation on a recurring schedule."
        />
        <Button onClick={() => { resetForm(); setShowCreate(true); }}>
          <Plus className="h-4 w-4 mr-2" />
          Create Schedule
        </Button>
      </div>

      {/* Reports List */}
      <Card>
        <CardHeader>
          <CardTitle>Active Schedules</CardTitle>
          <CardDescription>Manage your automated report generation schedules.</CardDescription>
        </CardHeader>
        <CardContent>
          {reports.length === 0 ? (
            <div className="text-center py-12">
              <Calendar className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
              <p className="text-muted-foreground">No scheduled reports yet</p>
              <p className="text-sm text-muted-foreground/70 mt-1">Click &ldquo;Create Schedule&rdquo; to set up automated report generation</p>
            </div>
          ) : (
            <div className="space-y-4">
              {reports.map((report) => (
                <div key={report.id} className="flex items-center justify-between p-4 border rounded-lg hover:bg-accent/50 transition-colors">
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <FileText className="h-5 w-5 text-primary" />
                    </div>
                    <div>
                      <h4 className="font-medium">{report.name}</h4>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1">
                        <span className="flex items-center gap-1">
                          <span className="px-2 py-0.5 rounded text-xs font-medium bg-muted">
                            {REPORT_TYPES.find(t => t.value === report.report_type)?.label || report.report_type}
                          </span>
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          {report.cron_expression}
                        </span>
                        <span className={`flex items-center gap-1 ${report.is_active ? 'text-green-600' : 'text-muted-foreground'}`}>
                          {report.is_active ? (
                            <>
                              <CheckCircle className="h-3.5 w-3.5" />
                              Active
                            </>
                          ) : (
                            <>
                              <Clock className="h-3.5 w-3.5" />
                              Paused
                            </>
                          )}
                        </span>
                        {report.next_run_at && (
                          <span className="flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5" />
                            Next: {format(new Date(report.next_run_at), 'MMM d, yyyy HH:mm')}
                          </span>
                        )}
                        {report.last_generated_at && (
                          <span className="flex items-center gap-1">
                            <RefreshCw className="h-3.5 w-3.5" />
                            Last: {format(new Date(report.last_generated_at), 'MMM d, yyyy HH:mm')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="icon" onClick={() => handleViewHistory(report.id)} title="View History">
                      <Clock className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleEdit(report)} title="Edit">
                      <Edit className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleToggleActive(report)} title={report.is_active ? 'Pause' : 'Activate'}>
                      {report.is_active ? <Clock className="h-4 w-4" /> : <CheckCircle className="h-4 w-4" />}
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDelete(report.id)} title="Delete" className="text-destructive hover:text-destructive">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* History Panel */}
      {selectedReportId && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Generation History</CardTitle>
              <CardDescription>Recent executions for the selected schedule</CardDescription>
            </div>
            <Button variant="ghost" size="icon" onClick={handleCloseHistory}>
              <X className="h-4 w-4" />
            </Button>
          </CardHeader>
          <CardContent>
            {historyLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : history.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No generation history yet
              </div>
            ) : (
              <div className="space-y-3">
                {history.map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between p-3 border rounded-lg">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${entry.status === 'success' ? 'bg-green-100' : 'bg-red-100'}`}>
                        {entry.status === 'success' ? (
                          <CheckCircle className="h-5 w-5 text-green-600" />
                        ) : (
                          <AlertCircle className="h-5 w-5 text-red-600" />
                        )}
                      </div>
                      <div>
                        <p className="font-medium">{entry.report_type}</p>
                        <p className="text-sm text-muted-foreground">
                          {format(new Date(entry.generated_at), 'MMM d, yyyy HH:mm:ss')}
                        </p>
                        {entry.error_message && (
                          <p className="text-sm text-red-600 mt-1">{entry.error_message}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-1 rounded text-xs font-medium ${entry.status === 'success' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        {entry.status}
                      </span>
                      {entry.file_path && (
                        <Button variant="outline" size="sm">Download</Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Create/Edit Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <CardHeader className="border-b">
              <CardTitle>{editingReport ? 'Edit Schedule' : 'Create New Schedule'}</CardTitle>
              <CardDescription>Configure automated report generation</CardDescription>
            </CardHeader>
            <form onSubmit={handleSubmit}>
              <CardContent className="space-y-4">
                <div>
                  <Label htmlFor="name">Schedule Name</Label>
                  <Input
                    id="name"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g., Monthly Sales Report"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="report_type">Report Type</Label>
                  <Select value={formData.report_type} onValueChange={(value) => setFormData({ ...formData, report_type: value })} required>
                    <SelectTrigger id="report_type">
                      <SelectValue placeholder="Select report type" />
                    </SelectTrigger>
                    <SelectContent>
                      {REPORT_TYPES.map((type) => (
                        <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="cron_expression">Schedule (Cron Expression)</Label>
                  <Select value={formData.cron_expression} onValueChange={(value) => setFormData({ ...formData, cron_expression: value })} required>
                    <SelectTrigger id="cron_expression">
                      <SelectValue placeholder="Select schedule" />
                    </SelectTrigger>
                    <SelectContent>
                      {CRON_PRESETS.map((preset) => (
                        <SelectItem key={preset.value} value={preset.value}>{preset.label}</SelectItem>
                      ))}
                      <SelectItem value="custom">Custom cron expression...</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground mt-1">
                    Uses standard cron format: minute hour day month weekday
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="is_active"
                    checked={formData.is_active}
                    onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-border text-primary focus:ring-primary/20"
                  />
                  <Label htmlFor="is_active" className="cursor-pointer">Active (enable automatic generation)</Label>
                </div>
              </CardContent>
              <CardFooter className="flex justify-end gap-2 border-t">
                <Button type="button" variant="outline" onClick={resetForm}>Cancel</Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  {editingReport ? 'Update' : 'Create'}
                </Button>
              </CardFooter>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}