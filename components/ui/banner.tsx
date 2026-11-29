// Copyright 2026 S Deepak Achary
// Licensed under the Apache License, Version 2.0
import { cn } from '@/lib/utils'

type BannerTone = 'notice' | 'danger'

const TONES: Record<BannerTone, string> = {
  // Amber carries warnings only, destructive carries destructive acts —
  // DESIGN.md §3. Both resolve to theme tokens so the dark theme mirrors them.
  notice: 'bg-amber-500/10 border-amber-500/20 text-amber-600',
  danger: 'bg-destructive/10 border-destructive/20 text-destructive',
}

// One panel used by every legal/DPO callout and the billing banner set. It
// replaces the hand-rolled `bg-amber-500/10 border border-amber-500/20 ...`
// copies that had drifted apart across pages. The amber token is theme-tuned,
// so the text tone stays correct in dark mode without a `dark:` variant.
export function Banner({
  tone = 'notice',
  className,
  children,
}: {
  tone?: BannerTone
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-lg border border-current/20 p-3 text-xs',
        TONES[tone],
        className
      )}
    >
      {children}
    </div>
  )
}
