'use client'

import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api-client'
import { Loader2, CheckCircle, XCircle, Clock, FileText, Filter, MoreHorizontal, Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageHeader } from '@/components/ui/page-header'
import { toast } from 'sonner'
import { format } from 'date-fns'

interface ApprovalRequest {
  id: string
  type: string
  title: string
  description: string | null
  amount: number | null
  currency: string
  status: 'pending' | 'approved' | 'rejected'
  requested_by: string
  requested_by_name: string
  reviewed_by: string | null
  reviewed_by_name: string | null
  review_note: string | null
  created_at: string
  reviewed_at: string | null
}

interface ApprovalFilters {
  status: string
  type: string
}

const STATUS_OPTIONS = [
  { value: 'all', label: 'All Status' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
]

const TYPE_OPTIONS = [
  { value: 'all', label: 'All Types' },
  { value: 'expense', label: 'Expense' },
  { value: 'purchase', label: 'Purchase Order' },
  { value: 'payment', label: 'Payment' },
  { value: 'journal', label: 'Journal Entry' },
  { value: 'settlement', label: 'Settlement' },
]

export default function ApprovalsPage() {
  const [requests, setRequests] = useState<ApprovalRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState<ApprovalFilters>({
    status: 'all',
    type: 'all',
  })
  const [selectedRequest, setSelectedRequest] = useState<ApprovalRequest | null>(null)
  const [showDetail, setShowDetail] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)

  const fetchRequests = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (filters.status !== 'all') params.append('status', filters.status)
      if (filters.type !== 'all') params.append('type', filters.type)
      const data = await api.get<{ requests: ApprovalRequest[] }>(`/approval-requests?${params.toString()}`)
      setRequests(data.requests || [])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to fetch approval requests:', err)
      }
      toast.error('Failed to load approval requests')
    } finally {
      setLoading(false)
    }
  }, [filters])

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!cancelled) await fetchRequests()
    }
    load()
    return () => { cancelled = true }
  }, [fetchRequests])

  const handleAction = async (requestId: string, action: 'approve' | 'reject', note?: string) => {
    setActionLoading(requestId)
    try {
      await api.put(`/approval-requests/${requestId}/${action}`, { review_note: note })
      toast.success(action === 'approve' ? 'Request approved' : 'Request rejected')
      fetchRequests()
      if (selectedRequest?.id === requestId) {
        setShowDetail(false)
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.error(`Failed to ${action} request:`, err)
      }
      toast.error(err instanceof Error ? err.message : `Failed to ${action}`)
    } finally {
      setActionLoading(null)
    }
  }

  const handleView = (request: ApprovalRequest) => {
    setSelectedRequest(request)
    setShowDetail(true)
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'approved': return 'text-green-600 bg-green-100'
      case 'rejected': return 'text-red-600 bg-red-100'
      case 'pending': return 'text-yellow-600 bg-yellow-100'
      default: return 'text-muted-foreground bg-muted'
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'approved': return <CheckCircle className="h-4 w-4" />
      case 'rejected': return <XCircle className="h-4 w-4" />
      case 'pending': return <Clock className="h-4 w-4" />
      default: return <FileText className="h-4 w-4" />
    }
  }

  const getTypeLabel = (type: string) => {
    return TYPE_OPTIONS.find(t => t.value === type)?.label || type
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
          title="Approval Workflow"
          description="Review and approve pending requests from your team."
        />
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm font-medium text-muted-foreground">Filters:</span>
            </div>
            <div className="w-40">
              <Select value={filters.status} onValueChange={(value) => setFilters({ ...filters, status: value })}>
                <SelectTrigger>
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-48">
              <Select value={filters.type} onValueChange={(value) => setFilters({ ...filters, type: value })}>
                <SelectTrigger>
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  {TYPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" size="sm" onClick={() => { setFilters({ status: 'all', type: 'all' }); }}>Clear</Button>
          </div>
        </CardContent>
      </Card>

      {/* Requests List */}
      <Card>
        <CardHeader>
          <CardTitle>Approval Requests</CardTitle>
          <CardDescription>{requests.length} request(s) found</CardDescription>
        </CardHeader>
        <CardContent>
          {requests.length === 0 ? (
            <div className="text-center py-12">
              <FileText className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
              <p className="text-muted-foreground">No approval requests found</p>
              <p className="text-sm text-muted-foreground/70 mt-1">Requests will appear here when team members submit them</p>
            </div>
          ) : (
            <div className="space-y-3">
              {requests.map((request) => (
                <div key={request.id} className="flex items-center justify-between p-4 border rounded-lg hover:bg-accent/50 transition-colors">
                  <div className="flex items-center gap-4 min-w-0 flex-1">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                      <FileText className="h-5 w-5 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-medium truncate">{request.title}</h4>
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${getStatusColor(request.status)}`}>
                          {getStatusIcon(request.status)}
                          {request.status.charAt(0).toUpperCase() + request.status.slice(1)}
                        </span>
                        <span className="px-2 py-0.5 rounded text-xs text-muted-foreground bg-muted">
                          {getTypeLabel(request.type)}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1 flex-wrap">
                        <span className="truncate max-w-xs">Requested by: {request.requested_by_name}</span>
                        {request.amount && <span>Amount: ₹{(request.amount / 100).toLocaleString()}</span>}
                        <span>{format(new Date(request.created_at), 'MMM d, yyyy HH:mm')}</span>
                        {request.reviewed_at && request.reviewed_by_name && (
                          <span className="text-green-600">
                            Reviewed by {request.reviewed_by_name} at {format(new Date(request.reviewed_at), 'MMM d, HH:mm')}
                          </span>
                        )}
                      </div>
                      {request.description && (
                        <p className="text-sm text-muted-foreground mt-1 truncate max-w-2xl">{request.description}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Button variant="ghost" size="icon" onClick={() => handleView(request)} title="View Details">
                      <Eye className="h-4 w-4" />
                    </Button>
                    {request.status === 'pending' && (
                      <>
                        <Button variant="outline" size="sm" onClick={() => handleAction(request.id, 'approve')} disabled={actionLoading === request.id}>
                          <CheckCircle className="h-4 w-4 mr-1" />
                          Approve
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => handleAction(request.id, 'reject')} disabled={actionLoading === request.id} className="text-destructive border-destructive/50 hover:bg-destructive/10">
                          <XCircle className="h-4 w-4 mr-1" />
                          Reject
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Detail Modal */}
      {showDetail && selectedRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-card rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <CardHeader className="border-b flex flex-row items-center justify-between">
              <div>
                <CardTitle>{selectedRequest.title}</CardTitle>
                <CardDescription>Type: {getTypeLabel(selectedRequest.type)} • Status: {selectedRequest.status}</CardDescription>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setShowDetail(false)}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Requested By</Label>
                  <p className="font-medium">{selectedRequest.requested_by_name}</p>
                </div>
                <div>
                  <Label>Created At</Label>
                  <p className="font-medium">{format(new Date(selectedRequest.created_at), 'MMM d, yyyy HH:mm:ss')}</p>
                </div>
                {selectedRequest.amount && (
                  <div>
                    <Label>Amount</Label>
                    <p className="font-medium text-lg">₹{(selectedRequest.amount / 100).toLocaleString()}</p>
                  </div>
                )}
                <div>
                  <Label>Currency</Label>
                  <p className="font-medium">{selectedRequest.currency}</p>
                </div>
              </div>
              {selectedRequest.description && (
                <div>
                  <Label>Description</Label>
                  <p className="whitespace-pre-wrap">{selectedRequest.description}</p>
                </div>
              )}
              {selectedRequest.reviewed_at && (
                <div className="border-t pt-4">
                  <Label>Review Details</Label>
                  <div className="grid grid-cols-2 gap-4 mt-2">
                    <div>
                      <Label>Reviewed By</Label>
                      <p className="font-medium">{selectedRequest.reviewed_by_name}</p>
                    </div>
                    <div>
                      <Label>Reviewed At</Label>
                      <p className="font-medium">{format(new Date(selectedRequest.reviewed_at!), 'MMM d, yyyy HH:mm:ss')}</p>
                    </div>
                    {selectedRequest.review_note && (
                      <div className="col-span-2">
                        <Label>Review Note</Label>
                        <p className="whitespace-pre-wrap bg-muted/50 p-3 rounded">{selectedRequest.review_note}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
            {selectedRequest.status === 'pending' && (
              <CardFooter className="flex justify-end gap-2 border-t">
                <Button variant="outline" onClick={() => setShowDetail(false)}>Close</Button>
                <Button onClick={() => handleAction(selectedRequest.id, 'reject')} disabled={actionLoading === selectedRequest.id} className="text-destructive border-destructive/50 hover:bg-destructive/10">
                  <XCircle className="h-4 w-4 mr-1" />
                  Reject
                </Button>
                <Button onClick={() => handleAction(selectedRequest.id, 'approve')} disabled={actionLoading === selectedRequest.id}>
                  <CheckCircle className="h-4 w-4 mr-1" />
                  Approve
                </Button>
              </CardFooter>
            )}
          </div>
        </div>
      )}
    </div>
  )
}