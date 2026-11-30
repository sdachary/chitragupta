'use client'

import { useState, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Loader2, Plus, Trash2, User, Building2, Search, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { StatCard } from '@/components/ui/stat-card'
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

export default function PartiesPage() {
  const supabase = useMemo(() => createClient(), [])
  const [parties, setParties] = useState<Party[]>([])
  const [loading, setLoading] = useState(false)
  const [fetchLoading, setFetchLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'customer' | 'supplier'>('all')
  const [search, setSearch] = useState('')
  const [form, setForm] = useState({ name: '', phone: '', gstin: '', pan: '', type: 'customer' as 'customer' | 'supplier' })
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; name: string } | null>(null)
  const [showForm, setShowForm] = useState(false)

  async function fetchParties() {
    try {
      const { data, error } = await supabase
        .from('parties')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      setParties(data || [])
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch parties:', error)
    } finally {
      setFetchLoading(false)
    }
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { fetchParties() }, [supabase])

  const handleAdd = async () => {
    if (!form.name.trim()) {
      toast.error('Party name is required')
      return
    }
    setLoading(true)
    try {
      const { error } = await supabase
        .from('parties')
        .insert({ name: form.name.trim(), phone: form.phone || null, gstin: form.gstin || null, pan: form.pan || null, type: form.type })
      if (error) throw error
      toast.success(`${form.type === 'customer' ? 'Customer' : 'Supplier'} added successfully`)
      setForm({ name: '', phone: '', gstin: '', pan: '', type: form.type })
      setShowForm(false)
      fetchParties()
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to add party'
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteConfirm) return
    const { id } = deleteConfirm
    try {
      const { error } = await supabase.from('parties').delete().eq('id', id)
      if (error) throw error
      toast.success('Party deleted')
      setDeleteConfirm(null)
      fetchParties()
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to delete'
      toast.error(message)
    }
  }

  const filtered = parties.filter(p => {
    const matchType = filter === 'all' || p.type === filter
    const matchSearch = !search || p.name.toLowerCase().includes(search.toLowerCase()) || (p.phone && p.phone.includes(search))
    return matchType && matchSearch
  })

  const customers = parties.filter(p => p.type === 'customer').length
  const suppliers = parties.filter(p => p.type === 'supplier').length

  if (fetchLoading) {
    return (
      <div className="space-y-4 max-w-6xl mx-auto">
        <div className="h-10 w-48 bg-muted rounded-lg animate-pulse" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[1,2,3].map(i => (
            <div key={i} className="h-20 bg-muted rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3 max-w-6xl mx-auto">
      <PageHeader
        title="Parties"
        description="Customers and suppliers for billing and GST records."
        actions={
          <Button
            onClick={() => setShowForm(!showForm)}
            className="h-9 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
          >
            <Plus className="h-3 w-3 mr-2" />
            Add Party
          </Button>
        }
      />

      {/* Stats */}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Total" value={parties.length.toLocaleString('en-IN')} />
        <StatCard label="Customers" value={customers.toLocaleString('en-IN')} />
        <StatCard label="Suppliers" value={suppliers.toLocaleString('en-IN')} />
      </div>

      {/* Add Form */}
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
          >
            <Card className="border border-border/50 shadow-sm rounded-lg bg-card">
              <CardHeader className="bg-muted/30 py-2 px-4 border-b border-border/60">
                <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Plus className="h-4 w-4 text-primary" />
                  Add New Party
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-3">
                <div className="flex gap-3">
                  <div className="flex gap-1 bg-muted/50 p-1 rounded-lg">
                    <button
                      onClick={() => setForm({ ...form, type: 'customer' })}
                      className={`px-3 py-1.5 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all ${
                        form.type === 'customer' ? 'bg-background text-primary' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      Customer
                    </button>
                    <button
                      onClick={() => setForm({ ...form, type: 'supplier' })}
                      className={`px-3 py-1.5 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all ${
                        form.type === 'supplier' ? 'bg-background text-primary' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      Supplier
                    </button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="party-name" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Name</label>
                    <Input
                      id="party-name"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Party name"
                      className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="party-phone" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Phone</label>
                    <Input
                      id="party-phone"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      placeholder="Optional"
                      className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-mono tabular-nums tracking-wide"
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="party-gstin" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">GSTIN</label>
                    <Input
                      id="party-gstin"
                      value={form.gstin}
                      onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                      placeholder="Optional"
                      className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-mono tabular-nums tracking-wide"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="party-pan" className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">PAN</label>
                    <Input
                      id="party-pan"
                      value={form.pan}
                      onChange={(e) => setForm({ ...form, pan: e.target.value })}
                      placeholder="Optional"
                      className="h-9 rounded-md border-border bg-muted/20 focus:bg-background transition-all text-xs font-mono tabular-nums tracking-wide"
                    />
                  </div>
                </div>
                <div className="flex gap-2 justify-end">
                  <Button variant="ghost" onClick={() => setShowForm(false)} className="h-9 text-xs font-bold text-muted-foreground">
                    Cancel
                  </Button>
                  <Button onClick={handleAdd} disabled={loading} className="h-9 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs">
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add Party'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="flex gap-1 bg-muted/50 p-1 rounded-lg w-fit">
          {(['all', 'customer', 'supplier'] as const).map(type => (
            <button
              key={type}
              onClick={() => setFilter(type)}
              className={`px-3 py-1.5 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all ${
                filter === type ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {type === 'all' ? 'All' : type === 'customer' ? 'Customers' : 'Suppliers'}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search parties..."
            className="h-9 w-full sm:w-56 pl-9 rounded-lg border-border bg-muted/20 focus:bg-background text-xs"
          />
        </div>
      </div>

      {/* List */}
{filtered.length === 0 ? (
        <EmptyState
          icon={User}
          title="No parties found"
          hint={search ? 'Try a different search term' : 'Add your first customer or supplier to get started'}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((party, index) => (
            <motion.div
              key={party.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05 }}
            >
              <Link href={`/parties/${party.id}`} className="block">
                <div className="bg-card border border-border rounded-lg p-4 hover:border-primary/30 transition-colors group">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-lg flex items-center justify-center bg-primary/10 text-primary border border-primary/20">
                        {party.type === 'customer' ? <User className="h-5 w-5" /> : <Building2 className="h-5 w-5" />}
                      </div>
                      <div>
                        <p className="text-sm font-bold text-foreground">{party.name}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border bg-primary/10 text-primary border-primary/20">
                            {party.type}
                          </span>
                          {party.phone && <span className="text-[10px] text-muted-foreground">{party.phone}</span>}
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => { e.preventDefault(); setDeleteConfirm({ id: party.id, name: party.name }) }}
                      className="h-8 w-8 text-muted-foreground hover:text-red-500 hover:bg-red-500/10 rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </Link>
            </motion.div>
          ))}
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteConfirm} onOpenChange={(open) => { if (!open) setDeleteConfirm(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Party</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete <strong>{deleteConfirm?.name}</strong>? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteConfirm(null)} className="h-9 text-xs font-bold">
              Cancel
            </Button>
            <Button onClick={handleDelete} className="h-9 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold text-xs">
              <AlertTriangle className="h-3 w-3 mr-2" />
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
