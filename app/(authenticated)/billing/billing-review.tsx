'use client'

import { CheckCircle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { BillingItem, BillingMode, Party } from './billing-common'

interface BillingReviewProps {
  mode: BillingMode
  items: BillingItem[]
  selectedParty: Party | null
  customerGstin: string
  subTotal: number
  sgstAmount: number
  cgstAmount: number
  igstAmount: number
  grandTotal: number
}

export function BillingReview({ mode, items, selectedParty, customerGstin, subTotal, sgstAmount, cgstAmount, igstAmount, grandTotal }: BillingReviewProps) {
  return (
    <Card className="border border-border/50 shadow-sm rounded-lg bg-background">
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <CheckCircle className="h-4 w-4 text-primary" />
          Review Invoice
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-3">
        <div className="bg-primary/10 rounded-lg p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-primary">Customer</p>
          <p className="text-sm font-bold text-foreground mt-0.5">{selectedParty?.name || 'Walk-in Customer'}</p>
          {mode === 'GST Bill' && customerGstin && (
            <p className="text-xs text-muted-foreground mt-1 font-mono tracking-wide">GSTIN: {customerGstin}</p>
          )}
        </div>
        {items.filter(i => i.item_name).map((item) => (
          <div key={item.id} className="flex items-center justify-between bg-muted rounded-lg p-3">
            <div>
              <p className="text-xs font-bold text-foreground">
                {item.variant_label ? `${item.item_name} — ${item.variant_label}` : item.item_name}
              </p>
              {item.batch_label && (
                <p className="text-[10px] text-muted-foreground">Lot {item.batch_label}</p>
              )}
              <p className="text-[10px] text-muted-foreground">{item.quantity} × ₹{parseFloat(item.unit_price as string || '0').toFixed(2)}</p>
            </div>
            <p className="text-sm font-bold text-foreground tabular-nums">₹{item.total_price.toFixed(2)}</p>
          </div>
        ))}
        <div className="bg-background dark:bg-muted/50 rounded-lg p-3 border border-border/50 text-foreground space-y-1 tabular-nums">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Subtotal</span>
            <span>₹{subTotal.toFixed(2)}</span>
          </div>
          {mode === 'GST Bill' && (
            <>
              {sgstAmount > 0 && <div className="flex justify-between text-xs text-muted-foreground"><span>SGST</span><span>₹{sgstAmount.toFixed(2)}</span></div>}
              {cgstAmount > 0 && <div className="flex justify-between text-xs text-muted-foreground"><span>CGST</span><span>₹{cgstAmount.toFixed(2)}</span></div>}
              {igstAmount > 0 && <div className="flex justify-between text-xs text-muted-foreground"><span>IGST</span><span>₹{igstAmount.toFixed(2)}</span></div>}
            </>
          )}
          <div className="pt-2 border-t border-border flex justify-between text-sm font-bold">
            <span>Total</span>
            <span>₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}