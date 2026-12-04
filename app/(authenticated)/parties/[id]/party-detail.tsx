'use client'

import { useState, useEffect } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { api } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Edit3, Save, X, User, Building2, Loader2, Receipt, Package } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'

interface Party {
  id: string
  name: string
  phone: string | null
  gstin: string | null
  pan: string | null
  type: 'customer' | 'supplier'
  created_at: string
}

interface SaleTxn {
  id: string
  invoice_number: string | null
  customer_name: string | null
  total_amount: number
  net_amount: number
  mode: string
  created_at: string
}

interface PurchaseTxn {
  id: string
  invoice_number: string | null
  supplier_name: string | null
  total_amount: number
  transaction_date: string
  transaction_type: string | null
  created_at: string
}

// A row of the live ledger (chitragupta.transactions). Money is integer paise.
interface LiveTxn {
  id: string
  type: string
  description: string | null
  customer_name: string | null
  // The customer this entry is for (KAN-171). NULL for a walk-in, a purchase
  // or a row written before the id existed.
  customer_id: string | null
  amount: number | null
  amount_paise: number | null
  created_at: string
}

const rupees = (t: LiveTxn) => Number(t.amount_paise ?? Math.round(Number(t.amount || 0) * 100)) / 100

const toSale = (t: LiveTxn): SaleTxn => ({
  id: t.id,
  invoice_number: null,
  customer_name: t.customer_name,
  total_amount: rupees(t),
  net_amount: rupees(t),
  mode: t.type,
  created_at: t.created_at,
})

const toPurchase = (t: LiveTxn): PurchaseTxn => ({
  id: t.id,
  invoice_number: null,
  supplier_name: t.customer_name,
  total_amount: rupees(t),
  transaction_date: t.created_at.slice(0, 10),
  transaction_type: t.type,
  created_at: t.created_at,
})

export default function PartyDetailClient() {
  const params = useParams()
  const id = params.id as string

  const [party, setParty] = useState<Party | null>(null)
  const [sales, setSales] = useState<SaleTxn[]>([])
  const [purchases, setPurchases] = useState<PurchaseTxn[]>([])
  const [fetchLoading, setFetchLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)

  const [editForm, setEditForm] = useState({ name: '', phone: '', gstin: '', pan: '' })

  useEffect(() => {
    async function loadData() {
      try {
        const { party: partyData } = await api.get<{ party: Party }>(`/parties/${id}`)
        setParty(partyData)
        setEditForm({
          name: partyData.name,
          phone: partyData.phone || '',
          gstin: partyData.gstin || '',
          pan: partyData.pan || '',
        })

        // The live ledger is `transactions` (the old sales_transactions /
        // purchase_transactions tables have no writer since the fold). The
        // entry names its customer by id now (KAN-171) - the name alone
        // cannot tell two customers of the same name apart. A row written
        // before the id existed still links by name.
        const { transactions } = await api.get<{ transactions: LiveTxn[] }>('/transactions?limit=200')
        const mine = (transactions || []).filter(
          (t) => t.customer_id === partyData.id || (t.customer_id == null && t.customer_name === partyData.name),
        )

        if (partyData.type === 'customer') {
          setSales(mine.filter((t) => t.type === 'income').map(toSale))
          setPurchases([])
        } else {
          setPurchases(mine.filter((t) => t.type === 'expense').map(toPurchase))
          setSales([])
        }
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch party:', error)
        toast.error('Failed to load party details')
      } finally {
        setFetchLoading(false)
      }
    }
    loadData()
  }, [id])

  const handleSave = async () => {
    if (!editForm.name.trim()) {
      toast.error('Party name is required')
      return
    }
    setSaving(true)
    try {
      const { party: updated } = await api.patch<{ party: Party }>(`/parties/${id}`, {
        name: editForm.name.trim(),
        phone: editForm.phone || null,
        gstin: editForm.gstin || null,
        pan: editForm.pan || null,
      })
      toast.success('Party updated')
      setEditing(false)
      setParty(updated)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update party'
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  const handleCancel = () => {
    if (!party) return
    setEditForm({
      name: party.name,
      phone: party.phone || '',
      gstin: party.gstin || '',
      pan: party.pan || '',
    })
    setEditing(false)
  }

  if (fetchLoading) {
    return (
      <div className="space-y-4 max-w-6xl mx-auto">
        <div className="h-6 w-32 bg-muted rounded-lg animate-pulse" />
        <div className="h-48 bg-muted rounded-lg animate-pulse" />
        <div className="h-64 bg-muted rounded-lg animate-pulse" />
      </div>
    )
  }

  if (!party) {
    return (
      <div className="max-w-6xl mx-auto text-center py-16">
        <p className="text-sm font-bold text-foreground">Party not found</p>
        <Link href="/parties" className="text-xs text-primary hover:underline font-semibold mt-2 inline-block">
          Back to Parties
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      {/* Header */}
      <PageHeader
        backHref="/parties"
        title={party.name}
        description={party.type === 'customer' ? 'Customer' : 'Supplier'}
        actions={
          !editing ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditing(true)}
              className="h-8 text-xs font-bold text-primary hover:bg-primary/10"
            >
              <Edit3 className="h-3 w-3 mr-1.5" />
              Edit
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleCancel}
                disabled={saving}
                className="h-8 text-xs font-bold text-muted-foreground"
              >
                <X className="h-3 w-3 mr-1.5" />
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleSave}
                disabled={saving}
                className="h-8 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
              >
                {saving ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Save className="h-3 w-3 mr-1.5" />
                )}
                {saving ? 'Saving...' : 'Save'}
              </Button>
            </>
          )
        }
      />

      {/* Party Info Card */}
      <Card className="border-border bg-background">
        <CardHeader className="py-3 px-5 border-b border-border/60 flex flex-row items-center gap-2">
          {party.type === 'customer' ? (
            <User className="h-4 w-4 text-primary" />
          ) : (
            <Building2 className="h-4 w-4 text-primary" />
          )}
          <CardTitle className="text-sm font-bold text-foreground">
            {party.type === 'customer' ? 'Customer' : 'Supplier'} Information
          </CardTitle>
        </CardHeader>
        <CardContent className="p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Name"
              value={editForm.name}
              editing={editing}
              onChange={(v) => setEditForm({ ...editForm, name: v })}
            />
            <Field
              label="Phone"
              value={editForm.phone}
              editing={editing}
              onChange={(v) => setEditForm({ ...editForm, phone: v })}
              mono
            />
            <Field
              label="GSTIN"
              value={editForm.gstin}
              editing={editing}
              onChange={(v) => setEditForm({ ...editForm, gstin: v })}
              mono
            />
            <Field
              label="PAN"
              value={editForm.pan}
              editing={editing}
              onChange={(v) => setEditForm({ ...editForm, pan: v })}
              mono
            />
          </div>
        </CardContent>
      </Card>

      {/* Transactions Card */}
      <Card className="border-border bg-background">
        <CardHeader className="py-3 px-5 border-b border-border/60">
          <CardTitle className="text-sm font-bold text-foreground">
            {party.type === 'customer' ? 'Sales Transactions' : 'Purchase Transactions'}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {party.type === 'customer' ? (
            sales.length === 0 ? (
              <EmptyState icon={Receipt} title="No sales transactions" hint="This customer has no billing history yet" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Date</TableHead>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Invoice</TableHead>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Mode</TableHead>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest text-right">Total</TableHead>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest text-right">Net</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sales.map((txn) => (
                    <TableRow key={txn.id}>
                      <TableCell className="text-xs text-foreground">
                        {new Date(txn.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </TableCell>
                      <TableCell className="text-xs font-medium text-foreground font-mono tracking-wide">
                        {txn.invoice_number || '—'}
                      </TableCell>
                      <TableCell>
                        <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                          txn.mode === 'GST Bill' ? 'bg-primary/10 text-primary border-primary/20' :
                          txn.mode === 'Bill' ? 'bg-primary/10 text-primary border-primary/20' :
                          'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                        }`}>
                          {txn.mode}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-foreground text-right font-medium tabular-nums">
                        ₹{Number(txn.total_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-xs text-foreground text-right tabular-nums">
                        ₹{Number(txn.net_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          ) : (
            purchases.length === 0 ? (
              <EmptyState icon={Package} title="No purchase transactions" hint="This supplier has no purchase history yet" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Date</TableHead>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Invoice</TableHead>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Type</TableHead>
                    <TableHead className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {purchases.map((txn) => (
                    <TableRow key={txn.id}>
                      <TableCell className="text-xs text-foreground">
                        {new Date(txn.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </TableCell>
                      <TableCell className="text-xs font-medium text-foreground font-mono tracking-wide">
                        {txn.invoice_number || '—'}
                      </TableCell>
                      <TableCell>
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20">
                          {txn.transaction_type || 'purchase'}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-foreground text-right font-medium tabular-nums">
                        ₹{Number(txn.total_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function Field({
  label,
  value,
  editing,
  onChange,
  mono,
}: {
  label: string
  value: string
  editing: boolean
  onChange: (v: string) => void
  mono?: boolean
}) {
  const traits = mono ? ' font-mono tabular-nums tracking-wide' : ''

  if (editing) {
    return (
      <div className="space-y-1">
        <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">{label}</label>
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={label}
          className={`h-9 rounded-md border-border bg-muted/20 focus:bg-background text-xs${traits}`}
        />
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">{label}</label>
      <p className={`text-sm font-medium text-foreground${traits}`}>{value || <span className="text-muted-foreground">—</span>}</p>
    </div>
  )
}
