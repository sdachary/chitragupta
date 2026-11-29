'use client'

import Link from 'next/link'
import { User, Phone } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { BillingMode, Party } from './billing-common'
import { isExpired, type StockBatchRow, type StockOption } from '@/lib/stock'

interface BatchSelectProps {
  /** '' means no lot chosen. */
  value: string
  batches: StockBatchRow[]
  /** FEFO suggestion, highlighted so the merchant sees what we assumed. */
  suggestedId: string
  today: string
  onChange: (batch: StockBatchRow | null) => void
  size?: 'sm' | 'lg'
}

/**
 * Lot picker. Shown only when the selected item actually has batches, so a
 * merchant with no lots sees exactly the layout they had before.
 */
export function BatchSelect({ value, batches, suggestedId, today, onChange, size = 'lg' }: BatchSelectProps) {
  if (batches.length === 0) return null
  const isLg = size === 'lg'
  return (
    <Select
      value={value || '__none'}
      onValueChange={(key) => onChange(batches.find(b => b.id === key) || null)}
    >
      <SelectTrigger className={cn(
        isLg ? "h-11 rounded-lg text-xs" : "h-8 rounded-md text-xs",
        "border-border bg-background font-medium",
      )}>
        <SelectValue placeholder="No lot" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__none" className={isLg ? "text-sm" : "text-xs"}>
          No lot (sell from item total)
        </SelectItem>
        {batches.map(b => {
          const expired = isExpired(b, today)
          const label = `${b.batch_no} · ${Number(b.quantity).toFixed(2)}${b.expiry_date ? ` · exp ${b.expiry_date}` : ''}${b.id === suggestedId ? ' · FEFO' : ''}`
          return (
            <SelectItem
              key={b.id}
              value={b.id}
              disabled={expired}
              className={cn(expired && "opacity-50", isLg ? "text-sm" : "text-xs")}
            >
              {label}{expired ? ' · expired' : ''}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}

interface ItemSelectProps {
  /** stock.id or stock_variants.id — the key on StockOption. */
  value: string
  onChange: (option: StockOption) => void
  availableStock: StockOption[]
  stockLoading: boolean
  size?: 'sm' | 'lg'
}

export function ItemSelect({ value, onChange, availableStock, stockLoading, size = 'lg' }: ItemSelectProps) {
  // A merchant can hold both "Cotton Shirt" and "Cotton Shirt — Blue / L"
  // rows in their book. Bare item names sort first so the plain item, the one a
  // merchant with no variants expects, is at the top of the list.
  const ordered = [...availableStock].sort((a, b) => {
    const plain = (o: StockOption) => (o.variant_id ? 1 : 0)
    return plain(a) - plain(b) || a.label.localeCompare(b.label)
  })

  const isLg = size === 'lg'
  return (
    <Select
      value={value}
      onValueChange={(key) => {
        const option = ordered.find(o => o.key === key)
        if (option) onChange(option)
      }}
    >
      <SelectTrigger className={cn(
        isLg ? "h-11 rounded-lg text-sm" : "h-8 rounded-md text-xs",
        "border-border bg-background font-medium"
      )}>
        <SelectValue placeholder="Select item..." />
      </SelectTrigger>
      <SelectContent>
        {stockLoading ? (
          <div className={cn("text-xs text-muted-foreground", isLg ? "px-3 py-2" : "px-3 py-2")}>Loading...</div>
        ) : (
          ordered.map(s => (
            <SelectItem key={s.key} value={s.key} className={isLg ? "text-sm" : "text-xs"}>
              {s.label} ({Number(s.quantity).toFixed(2)} in stock)
            </SelectItem>
          ))
        )}
        {!stockLoading && ordered.length === 0 && (
          <div className="px-3 py-2 text-xs text-muted-foreground">No items in stock</div>
        )}
      </SelectContent>
    </Select>
  )
}

interface PartySelectProps {
  parties: Party[]
  selectedParty: Party | null
  onSelect: (party: Party | null) => void
  size?: 'sm' | 'lg'
}

function PartySelect({ parties, selectedParty, onSelect, size = 'lg' }: PartySelectProps) {
  const isLg = size === 'lg'
  return (
    <>
      <Select
        value={selectedParty?.id || 'walk-in'}
        onValueChange={(value) => onSelect(value === 'walk-in' ? null : parties.find(p => p.id === value) || null)}
      >
        <SelectTrigger className={cn(
          isLg ? "h-12 rounded-lg bg-muted/20 text-sm" : "h-9 rounded-md bg-muted/20 text-xs",
          "border-border font-medium"
        )}>
          <SelectValue placeholder="Select a customer..." />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="walk-in" className={isLg ? "text-sm" : "text-xs"}>Walk-in Customer</SelectItem>
          {parties.map(p => (
            <SelectItem key={p.id} value={p.id} className={cn("flex items-center justify-between", isLg ? "text-sm" : "text-xs")}>
              <span className="font-medium">{p.name}</span>
              {p.phone && <span className={cn("text-muted-foreground ml-2", isLg ? "text-xs" : "text-[10px]")}>{p.phone}</span>}
            </SelectItem>
          ))}
          {parties.length === 0 && (
            <div className={cn("text-xs text-muted-foreground text-center", isLg ? "px-4 py-3" : "px-3 py-2.5")}>
              No customers found. <Link href="/parties" className="text-primary hover:underline font-semibold">Add one</Link>
            </div>
          )}
        </SelectContent>
      </Select>
      {selectedParty?.phone && (
        <p className={cn("text-muted-foreground font-medium", isLg ? "text-xs" : "text-[10px]")}>
          {!isLg && <Phone className="h-3 w-3 mr-1 inline" />}
          {selectedParty.phone}
        </p>
      )}
    </>
  )
}

interface CustomerGstFieldsProps {
  mode: BillingMode
  customerGstin: string
  onGstinChange: (v: string) => void
  customerType: 'B2B' | 'B2C'
  onTypeChange: (t: 'B2B' | 'B2C') => void
  size?: 'sm' | 'lg'
}

function CustomerGstFields({ mode, customerGstin, onGstinChange, customerType, onTypeChange, size = 'lg' }: CustomerGstFieldsProps) {
  if (mode !== 'GST Bill') return null
  const isLg = size === 'lg'
  return (
    <>
      <Input
        value={customerGstin}
        onChange={(e) => onGstinChange(e.target.value.toUpperCase())}
        className={cn(
          isLg ? "h-11 rounded-lg text-sm" : "h-9 rounded-lg text-xs",
          "border-border bg-background/50 font-mono tracking-wide"
        )}
        placeholder="Customer GSTIN (optional)"
        maxLength={15}
      />
      <Select value={customerType} onValueChange={(v) => onTypeChange(v as 'B2B' | 'B2C')}>
        <SelectTrigger className={cn(
          isLg ? "h-12 rounded-lg text-sm" : "h-9 rounded-md text-xs",
          "border-border bg-background/50 font-medium"
        )}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="B2B" className={isLg ? "text-sm" : "text-xs"}>B2B (Business)</SelectItem>
          <SelectItem value="B2C" className={isLg ? "text-sm" : "text-xs"}>B2C (Consumer)</SelectItem>
        </SelectContent>
      </Select>
    </>
  )
}

interface CustomerCardProps {
  className?: string
  size: 'sm' | 'lg'
  parties: Party[]
  selectedParty: Party | null
  onSelectParty: (party: Party | null) => void
  mode: BillingMode
  customerGstin: string
  onGstinChange: (v: string) => void
  customerType: 'B2B' | 'B2C'
  onTypeChange: (t: 'B2B' | 'B2C') => void
}

export function CustomerCard({ className, size, parties, selectedParty, onSelectParty, mode, customerGstin, onGstinChange, customerType, onTypeChange }: CustomerCardProps) {
  return (
    <Card className={cn("border border-border/50 shadow-sm rounded-lg overflow-hidden bg-background", className)}>
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <User className="h-4 w-4 text-primary" />
          Customer
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-3">
        <PartySelect parties={parties} selectedParty={selectedParty} onSelect={onSelectParty} size={size} />
        <CustomerGstFields
          mode={mode}
          customerGstin={customerGstin}
          onGstinChange={onGstinChange}
          customerType={customerType}
          onTypeChange={onTypeChange}
          size={size}
        />
      </CardContent>
    </Card>
  )
}