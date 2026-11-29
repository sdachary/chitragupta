'use client'

import { ChevronLeft, ChevronRight, Printer, Receipt } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import SubmitButton from '@/components/shared/submit-button'
import type { BillingMode } from './billing-common'
import type { RateSlab } from '@/lib/gst'

interface BillingSummaryProps {
  mode: BillingMode
  subTotal: number
  /** One entry per distinct GST rate on the invoice, ascending. */
  slabs: RateSlab[]
  isInterState: boolean
  totalTax: number
  roundOff: number
  grandTotal: number
  step: number
  steps: string[]
  canProceed: boolean
  loading: boolean
  onSubmit: () => void
  onStepChange: (step: number) => void
}

export function BillingSummary({ mode, subTotal, slabs, isInterState, totalTax, roundOff, grandTotal, step, steps, canProceed, loading, onSubmit, onStepChange }: BillingSummaryProps) {
  const submitIcon = mode === 'Estimation' ? Printer : Receipt
  return (
    <Card className="border border-border/50 shadow-sm rounded-lg bg-card overflow-hidden relative">
      <CardHeader className="p-4 pb-1">
        <CardTitle className="text-[10px] font-bold opacity-60 uppercase tracking-[0.2em]">Summary</CardTitle>
      </CardHeader>
      <CardContent className="p-4 pt-2 space-y-3 tabular-nums">
        <div className="space-y-2">
          <div className="flex justify-between text-xs font-medium text-muted-foreground">
            <span>Subtotal</span>
            <span>₹{subTotal.toFixed(2)}</span>
          </div>
          {mode === 'GST Bill' && (
            <>
              <div className="flex justify-between text-xs font-medium text-muted-foreground">
                <span>Taxable Value</span>
                <span>₹{subTotal.toFixed(2)}</span>
              </div>
              {/* Tax is summarised per slab. A single blended CGST/SGST line is
                  wrong on a mixed-rate invoice — the slab is what the CA files. */}
              {slabs.map((s) =>
                s.gstRate === 0 ? (
                  <div key={s.gstRate} className="flex justify-between text-xs font-medium text-muted-foreground">
                    <span>Exempt / zero-rated</span>
                    <span>₹{(s.taxablePaise / 100).toFixed(2)}</span>
                  </div>
                ) : isInterState ? (
                  <div key={s.gstRate} className="flex justify-between text-xs font-medium text-muted-foreground">
                    <span>IGST @ {s.gstRate}%</span>
                    <span>₹{(s.igstPaise / 100).toFixed(2)}</span>
                  </div>
                ) : (
                  <div key={s.gstRate}>
                    <div className="flex justify-between text-xs font-medium text-muted-foreground">
                      <span>CGST @ {s.gstRate / 2}%</span>
                      <span>₹{(s.cgstPaise / 100).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-xs font-medium text-muted-foreground">
                      <span>SGST @ {s.gstRate / 2}%</span>
                      <span>₹{(s.sgstPaise / 100).toFixed(2)}</span>
                    </div>
                  </div>
                ),
              )}
              <div className="flex justify-between text-xs font-medium text-muted-foreground">
                <span>Total Tax</span>
                <span>₹{totalTax.toFixed(2)}</span>
              </div>
              {roundOff !== 0 && (
                <div className="flex justify-between text-xs font-medium text-muted-foreground">
                  <span>Round off</span>
                  <span>
                    {roundOff > 0 ? '+' : '−'}₹{(Math.abs(roundOff) / 100).toFixed(2)}
                  </span>
                </div>
              )}
            </>
          )}
          <div className="pt-2 border-t border-border flex justify-between items-end">
            <div className="space-y-0.5">
              <p className="text-[10px] font-bold text-primary uppercase tracking-[0.2em]">Grand Total</p>
              <p className="text-xl font-bold tracking-tight text-foreground font-mono tabular-nums">₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
            </div>
          </div>
        </div>

        <div className="md:hidden space-y-2">
          {step > 0 && (
            <Button
              onClick={() => onStepChange(step - 1)}
              variant="ghost"
              className="w-full h-11 rounded-lg border border-border text-muted-foreground hover:bg-accent hover:text-foreground text-xs font-bold"
            >
              <ChevronLeft className="h-4 w-4 mr-2" />
              Back: {steps[step - 1]}
            </Button>
          )}
          {step < steps.length - 1 ? (
            <Button
              onClick={() => onStepChange(step + 1)}
              disabled={!canProceed}
              className="w-full h-11 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
            >
              Next: {steps[step + 1]}
              <ChevronRight className="h-4 w-4 ml-2" />
            </Button>
          ) : (
            <SubmitButton
              onClick={onSubmit}
              loading={loading}
              icon={submitIcon}
              label={`Generate ${mode}`}
              className="w-full h-11 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
            />
          )}
        </div>

        <SubmitButton
          onClick={onSubmit}
          loading={loading}
          icon={submitIcon}
          label={`Generate ${mode}`}
          className="hidden md:flex w-full h-10 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold transition-all"
        />

        <div className="flex items-center justify-center">
          <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">Total is recalculated as you edit line items</span>
        </div>
      </CardContent>
    </Card>
  )
}