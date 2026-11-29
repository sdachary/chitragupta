'use client'

import { ChevronLeft, ChevronRight, Landmark, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import SubmitButton from '@/components/shared/submit-button'
import type { TdsResult } from './purchase-common'

interface PurchaseSummaryProps {
  totalAmount: number
  tdsResult: TdsResult | null
  netPayable: number
  step: number
  steps: string[]
  canProceed: boolean
  loading: boolean
  onSubmit: () => void
  onStepChange: (step: number) => void
}

export function PurchaseSummary({ totalAmount, tdsResult, netPayable, step, steps, canProceed, loading, onSubmit, onStepChange }: PurchaseSummaryProps) {
  return (
    <Card className="border-border rounded-lg bg-card">
      <CardHeader className="px-4 py-4 pb-1">
        <CardTitle className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Procurement Summary</CardTitle>
      </CardHeader>
      <CardContent className="p-4 pt-2 space-y-3">
        <div className="space-y-0.5">
          <p className="text-[10px] font-bold text-primary uppercase tracking-wider">Investment Total</p>
          <p className="text-xl font-bold tracking-tight text-foreground tabular-nums">₹{totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
        </div>

        {tdsResult && (
          <div className="bg-amber-500/10 rounded-lg p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
              <Landmark className="h-3 w-3" />
              <span className="text-[10px] font-bold uppercase tracking-wider">TDS {tdsResult.section} @ {tdsResult.rate}%</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-amber-600/80 dark:text-amber-400/80">TDS Amount</span>
              <span className="font-bold text-amber-600 dark:text-amber-400 tabular-nums">-₹{tdsResult.amount.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-xs pt-1 border-t border-amber-500/20">
              <span className="text-amber-600/80 dark:text-amber-400/80">Net Payable</span>
              <span className="font-bold text-foreground tabular-nums">₹{netPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
          </div>
        )}

        <div className="md:hidden space-y-2">
          {step > 0 && (
            <Button
              onClick={() => onStepChange(step - 1)}
              variant="ghost"
              className="w-full h-11 rounded-lg border border-border text-muted-foreground hover:bg-muted text-xs font-bold"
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
              icon={Save}
              label="Record Purchase"
              className="w-full h-11 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs"
            />
          )}
        </div>

        <SubmitButton
          onClick={onSubmit}
          loading={loading}
          icon={Save}
          label="Record Purchase"
          className="hidden md:flex w-full h-10 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-bold transition-all"
        />
      </CardContent>
    </Card>
  )
}