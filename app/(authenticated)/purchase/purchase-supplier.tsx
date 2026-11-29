'use client'

import { Building2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { TDS_SECTIONS } from '@/lib/gst'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import PartyDropdown from '@/components/shared/party-dropdown'
import type { Party } from './purchase-common'

interface SupplierFieldsProps {
  parties: Party[]
  selectedParty: Party | null
  onSelectParty: (party: Party) => void
  supplierGstin: string
  onSupplierGstinChange: (value: string) => void
  supplierPan: string
  onSupplierPanChange: (value: string) => void
  tdsSection: string
  onTdsSectionChange: (value: string) => void
  tdsDeducted: boolean
  onTdsDeductedChange: (value: boolean) => void
  notes: string
  onNotesChange: (value: string) => void
  size?: 'sm' | 'lg'
  idPrefix?: string
}

function SupplierFields({
  parties,
  selectedParty,
  onSelectParty,
  supplierGstin,
  onSupplierGstinChange,
  supplierPan,
  onSupplierPanChange,
  tdsSection,
  onTdsSectionChange,
  tdsDeducted,
  onTdsDeductedChange,
  notes,
  onNotesChange,
  size = 'lg',
  idPrefix = 'purchase-tds',
}: SupplierFieldsProps) {
  const isLg = size === 'lg'
  return (
    <>
      <PartyDropdown parties={parties} selectedParty={selectedParty} onSelect={onSelectParty} size={size} />
      <Input
        value={supplierGstin}
        onChange={(e) => onSupplierGstinChange(e.target.value.toUpperCase())}
        className={cn("border-border font-medium font-mono tabular-nums tracking-wide", isLg ? "h-12 rounded-lg bg-background/50 text-sm" : "h-9 rounded-md bg-muted/20 text-xs uppercase")}
        placeholder="Supplier GSTIN"
        maxLength={15}
      />
      <Input
        value={supplierPan}
        onChange={(e) => onSupplierPanChange(e.target.value.toUpperCase())}
        className={cn("border-border font-medium font-mono tabular-nums tracking-wide", isLg ? "h-12 rounded-lg bg-background/50 text-sm" : "h-9 rounded-md bg-muted/20 text-xs uppercase")}
        placeholder="Supplier PAN"
        maxLength={10}
      />
      <div className={cn("space-y-2", !isLg && "space-y-1.5")}>
        <label htmlFor={idPrefix} className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">TDS Section</label>
        <Select value={tdsSection} onValueChange={onTdsSectionChange}>
          <SelectTrigger id={idPrefix} className={cn("border-border font-medium", isLg ? "h-12 rounded-lg bg-background/50 text-sm" : "h-9 rounded-md bg-muted/20 text-xs")}>
            <SelectValue placeholder="No TDS" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No TDS</SelectItem>
            {Object.entries(TDS_SECTIONS).map(([key, config]) => (
              <SelectItem key={key} value={key} className={isLg ? "text-sm" : "text-xs"}>
                {config.label} ({config.rate}%)
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {tdsSection && (
          <label className={cn("flex items-center gap-2 cursor-pointer", !isLg && "pt-1")}>
            <input
              type="checkbox"
              checked={tdsDeducted}
              onChange={(e) => onTdsDeductedChange(e.target.checked)}
              className={cn("rounded border-border text-primary focus:ring-primary", isLg ? "h-4 w-4" : "h-3.5 w-3.5")}
            />
            <span className={cn("font-medium text-muted-foreground", isLg ? "text-xs" : "text-[10px]")}>Deduct TDS on this purchase</span>
          </label>
        )}
      </div>
      <div className="space-y-1">
        <label htmlFor={`${idPrefix}-notes`} className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Notes</label>
        <Input
          id={`${idPrefix}-notes`}
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
          className={cn("border-border font-medium", isLg ? "h-12 rounded-lg bg-background/50 text-sm" : "h-9 rounded-md bg-muted/20 text-xs")}
          placeholder="Notes..."
        />
      </div>
    </>
  )
}

interface SupplierCardProps extends SupplierFieldsProps {
  className?: string
}

export function SupplierCard({ className, ...fields }: SupplierCardProps) {
  return (
    <Card className={cn("border border-border/50 shadow-sm rounded-lg overflow-hidden bg-background", className)}>
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <Building2 className="h-4 w-4 text-primary" />
          Supplier
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-3">
        <SupplierFields {...fields} />
      </CardContent>
    </Card>
  )
}