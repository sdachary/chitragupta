import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Card } from '@/components/ui/card'

interface StatCardProps {
  label: string
  value: string
  hint?: ReactNode
  tone?: 'default' | 'warn'
  className?: string
}

export function StatCard({ label, value, hint, tone = 'default', className }: StatCardProps) {
  return (
    <Card className={cn('gap-4 p-6 text-sm', className)} data-slot="stat-card" data-tone={tone}>
      <span className={cn('block w-full h-1', tone === 'warn' ? 'bg-amber-600/40' : 'bg-primary')} />
      <div className="flex items-center justify-between gap-3">
        <p className="block font-bold uppercase tracking-widest text-muted-foreground text-xs">
          {label}
        </p>
        {hint && <span className="shrink-0 font-semibold text-primary">{hint}</span>}
      </div>
      <p
        className={cn(
          'mt-2 font-display text-2xl font-bold tracking-tight tabular-nums',
          tone === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-foreground'
        )}
      >
        {value}
      </p>
    </Card>
  )
}