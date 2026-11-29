'use client'

import { CheckCircle, Landmark } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Party, PurchaseItem, TdsResult } from './purchase-common'

interface PurchaseReviewProps {
  items: PurchaseItem[]
  selectedParty: Party | null
  supplierGstin: string
  supplierPan: string
  tdsResult: TdsResult | null
}

export function PurchaseReview({ items, selectedParty, supplierGstin, supplierPan, tdsResult }: PurchaseReviewProps) {
  return (
    <Card className="border-border rounded-lg bg-background overflow-hidden">
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <CheckCircle className="h-4 w-4 text-primary" />
          Review Purchase
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-3">
        <div className="bg-primary/10 rounded-lg p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-primary">Supplier</p>
          <p className="text-sm font-bold text-foreground mt-0.5">{selectedParty?.name}</p>
          {supplierGstin && <p className="text-xs text-muted-foreground mt-0.5 font-mono tracking-wide">GSTIN: {supplierGstin}</p>}
          {supplierPan && <p className="text-xs text-muted-foreground font-mono tracking-wide">PAN: {supplierPan}</p>}
        </div>
        {items.filter(i => i.item_name).map((item) => (
          <div key={item.id} className="flex items-center justify-between bg-muted rounded-lg p-3">
            <div>
              <p className="text-xs font-bold text-foreground">{item.item_name}</p>
              <p className="text-[10px] text-muted-foreground">{item.quantity} × ₹{parseFloat(item.purchase_price as string || '0').toFixed(2)}</p>
              {item.hsn_code && <p className="text-[10px] text-muted-foreground">HSN: {item.hsn_code}</p>}
            </div>
            <p className="text-sm font-bold text-foreground tabular-nums">₹{(item.quantity * parseFloat(item.purchase_price as string || '0')).toFixed(2)}</p>
          </div>
        ))}
        {tdsResult && (
          <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-3">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1">
              <Landmark className="h-3 w-3" />
              TDS - {tdsResult.section} @ {tdsResult.rate}%
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">TDS Amount</span>
              <span className="font-bold text-amber-600 dark:text-amber-400">-₹{tdsResult.amount.toFixed(2)}</span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}