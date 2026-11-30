'use client'

import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api-client'
import { Loader2, Upload, FileText, CheckCircle, AlertCircle, Clock, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageHeader } from '@/components/ui/page-header'
import { toast } from 'sonner'
import { format } from 'date-fns'

interface CsvImportError {
  row: number
  error: string
}

interface CsvImport {
  id: string
  import_type: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  total_rows: number
  successful_rows: number
  failed_rows: number
  error_details: CsvImportError[] | null
  error_message: string | null
  file_path: string
  file_name: string
  created_at: string
  started_at: string | null
  completed_at: string | null
}

const IMPORT_TYPES = [
  { value: 'transactions', label: 'Transactions (Sales/Purchase)' },
  { value: 'services', label: 'Services/Items' },
  { value: 'parties', label: 'Parties/Customers' },
  { value: 'stock', label: 'Stock Items' },
  { value: 'purchase_orders', label: 'Purchase Orders' },
]

export default function CsvImportPage() {
  const [imports, setImports] = useState<CsvImport[]>([])
  const [loading, setLoading] = useState(true)
  const [showUpload, setShowUpload] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [selectedType, setSelectedType] = useState('transactions')

  const fetchImports = useCallback(async () => {
    try {
      const data = await api.get<{ imports: CsvImport[] }>('/csv-imports')
      setImports(data.imports || [])
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch CSV imports:', err)
      toast.error('Failed to load import history')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!cancelled) await fetchImports()
    }
    load()
    return () => { cancelled = true }
  }, [fetchImports])

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      if (!file.name.endsWith('.csv')) {
        toast.error('Please select a CSV file')
        return
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error('File size must be less than 10MB')
        return
      }
      setSelectedFile(file)
    }
  }

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedFile) {
      toast.error('Please select a file')
      return
    }

    setUploading(true)
    try {
      // First, upload file to storage (simplified - in real app, use Supabase Storage)
      const formData = new FormData()
      formData.append('file', selectedFile)
      
      const uploadRes = await fetch(`${process.env.NEXT_PUBLIC_CHITRAGUPTA_API_URL || 'https://chitragupta.vayalabs.in'}/api/v1/upload/csv`, {
        method: 'POST',
        body: formData,
        credentials: 'include',
      })
      
      if (!uploadRes.ok) {
        const err = await uploadRes.json()
        throw new Error(err.message || 'File upload failed')
      }
      
      const { file_path } = await uploadRes.json()
      
      // Create import record
      await api.post('/csv-imports', {
        import_type: selectedType,
        file_path,
        file_name: selectedFile.name,
      })
      
      toast.success('CSV import queued for processing')
      setSelectedFile(null)
      setShowUpload(false)
      fetchImports()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to upload CSV:', err)
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  const handleDelete = async () => {
    if (!confirm('Are you sure you want to delete this import record?')) return
    try {
      // Note: No delete endpoint yet, but we could add one
      toast.info('Delete functionality coming soon')
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to delete import:', err)
      toast.error('Failed to delete')
    }
  }

  const handleRetry = async () => {
    try {
      // Could add a retry endpoint
      toast.info('Retry functionality coming soon')
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to retry import:', err)
      toast.error('Failed to retry')
    }
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'completed': return 'text-green-600 bg-green-100'
      case 'processing': return 'text-blue-600 bg-blue-100'
      case 'pending': return 'text-yellow-600 bg-yellow-100'
      case 'failed': return 'text-red-600 bg-red-100'
      default: return 'text-muted-foreground bg-muted'
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'completed': return <CheckCircle className="h-4 w-4" />
      case 'processing': return <Loader2 className="h-4 w-4 animate-spin" />
      case 'pending': return <Clock className="h-4 w-4" />
      case 'failed': return <AlertCircle className="h-4 w-4" />
      default: return <FileText className="h-4 w-4" />
    }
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
          title="CSV Import"
          description="Import data from CSV files into your ledger."
        />
        <Button onClick={() => { setSelectedFile(null); setShowUpload(true); }}>
          <Upload className="h-4 w-4 mr-2" />
          Import CSV
        </Button>
      </div>

      {/* Upload Modal */}
      {showUpload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md">
            <CardHeader className="border-b">
              <CardTitle>Upload CSV File</CardTitle>
              <CardDescription>Select a CSV file to import data</CardDescription>
            </CardHeader>
            <form onSubmit={handleUpload}>
              <CardContent className="space-y-4">
                <div>
                  <Label htmlFor="import_type">Import Type</Label>
                  <Select value={selectedType} onValueChange={setSelectedType} required>
                    <SelectTrigger id="import_type">
                      <SelectValue placeholder="Select import type" />
                    </SelectTrigger>
                    <SelectContent>
                      {IMPORT_TYPES.map((type) => (
                        <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="csv_file">CSV File</Label>
                  <Input
                    id="csv_file"
                    type="file"
                    accept=".csv"
                    onChange={handleFileSelect}
                    required
                  />
                  {selectedFile && (
                    <p className="text-sm text-muted-foreground mt-1">
                      Selected: {selectedFile.name} ({(selectedFile.size / 1024).toFixed(1)} KB)
                    </p>
                  )}
                </div>
                <div className="text-sm text-muted-foreground p-3 bg-muted/50 rounded-lg">
                  <p className="font-medium mb-2">CSV Format Requirements:</p>
                  <ul className="list-disc list-inside space-y-1">
                    <li>First row must contain headers</li>
                    <li>Date format: YYYY-MM-DD</li>
                    <li>Amount in paise (e.g., 10000 for ₹100.00)</li>
                    <li>GSTIN format: 15 characters</li>
                    <li>Max 10,000 rows per import</li>
                  </ul>
                </div>
              </CardContent>
              <CardFooter className="flex justify-end gap-2 border-t">
                <Button type="button" variant="outline" onClick={() => { setShowUpload(false); setSelectedFile(null); }}>Cancel</Button>
                <Button type="submit" disabled={uploading || !selectedFile}>
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  Upload & Import
                </Button>
              </CardFooter>
            </form>
          </div>
        </div>
      )}

      {/* Import History */}
      <Card>
        <CardHeader>
          <CardTitle>Import History</CardTitle>
          <CardDescription>Track your CSV import jobs and their status</CardDescription>
        </CardHeader>
        <CardContent>
          {imports.length === 0 ? (
            <div className="text-center py-12">
              <FileText className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
              <p className="text-muted-foreground">No CSV imports yet</p>
              <p className="text-sm text-muted-foreground/70 mt-1">Click &ldquo;Import CSV&rdquo; to upload your first file</p>
            </div>
          ) : (
            <div className="space-y-3">
              {imports.map((imp) => (
                <div key={imp.id} className="flex items-center justify-between p-4 border rounded-lg hover:bg-accent/50 transition-colors">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                      <FileText className="h-5 w-5 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className="font-medium truncate">{imp.file_name}</h4>
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${getStatusColor(imp.status)}`}>
                          {getStatusIcon(imp.status)}
                          {imp.status.charAt(0).toUpperCase() + imp.status.slice(1)}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1 flex-wrap">
                        <span className="truncate max-w-xs">Type: {IMPORT_TYPES.find(t => t.value === imp.import_type)?.label || imp.import_type}</span>
                        <span>Rows: {imp.total_rows || 0} (✓ {imp.successful_rows || 0} / ✗ {imp.failed_rows || 0})</span>
                        <span>{format(new Date(imp.created_at), 'MMM d, yyyy HH:mm')}</span>
                        {imp.started_at && <span>Started: {format(new Date(imp.started_at), 'HH:mm:ss')}</span>}
                        {imp.completed_at && <span>Completed: {format(new Date(imp.completed_at), 'HH:mm:ss')}</span>}
                      </div>
                      {imp.error_message && (
                        <p className="text-sm text-red-600 mt-1">{imp.error_message}</p>
                      )}
                      {imp.error_details && Array.isArray(imp.error_details) && imp.error_details.length > 0 && (
                        <details className="mt-2">
                          <summary className="text-sm text-muted-foreground cursor-pointer">View {imp.error_details.length} error(s)</summary>
                          <ul className="mt-1 text-xs text-red-600 list-disc list-inside max-h-32 overflow-auto">
                            {imp.error_details.slice(0, 10).map((err: CsvImportError, i: number) => (
                              <li key={i}>Row {err.row}: {err.error}</li>
                            ))}
                            {imp.error_details.length > 10 && <li>... and {imp.error_details.length - 10} more</li>}
                          </ul>
                        </details>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {imp.status === 'failed' && (
                      <Button variant="outline" size="icon" onClick={handleRetry} title="Retry">
                        <RefreshCw className="h-4 w-4" />
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" onClick={handleDelete} title="Delete" className="text-destructive hover:text-destructive">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}