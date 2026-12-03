'use client'

import Link from 'next/link'
import { Package, Receipt, Users, AlertCircle } from 'lucide-react'
import type { Notification } from '@/lib/notifications'

const notifStyles: Record<string, React.ReactNode> = {
  'package': <Package className="h-4 w-4" />,
  'receipt': <Receipt className="h-4 w-4" />,
  'users': <Users className="h-4 w-4" />,
  'alert-circle': <AlertCircle className="h-4 w-4" />,
}

const variantStyles: Record<string, { icon: string; chip: string; bg: string; text: string; desc: string }> = {
  // The emerald chip takes --primary-foreground (the label colour on an
  // emerald fill). The title and description sit on a translucent emerald
  // wash, not on the fill, so they take the ordinary ink there.
  emerald: { icon: 'bg-primary', chip: 'text-primary-foreground', bg: 'bg-accent dark:bg-primary/10 border-primary/20 dark:border-primary/20', text: 'text-foreground', desc: 'text-primary dark:text-foreground/80' },
  slate: { icon: 'bg-muted-foreground/20', chip: 'text-muted-foreground', bg: 'bg-muted border-border/50', text: 'text-foreground', desc: 'text-muted-foreground' },
  amber: { icon: 'bg-amber-500', chip: 'text-white', bg: 'bg-amber-50 dark:bg-amber-950 border-amber-100/50 dark:border-amber-900/50', text: 'text-amber-950 dark:text-amber-100', desc: 'text-amber-700 dark:text-amber-300' },
  rose: { icon: 'bg-rose-500', chip: 'text-white', bg: 'bg-rose-50 dark:bg-rose-950 border-rose-100/50 dark:border-rose-900/50', text: 'text-rose-950 dark:text-rose-100', desc: 'text-rose-700 dark:text-rose-300' },
}

export function NotificationItem({ n }: { n: Notification }) {
  return (
    <Link
      href={n.href || '#'}
      className={`p-3 rounded-xl ${variantStyles[n.variant].bg} border flex gap-3 block hover:opacity-80 transition-opacity`}
    >
      <div className={`h-8 w-8 rounded-lg ${variantStyles[n.variant].icon} flex items-center justify-center ${variantStyles[n.variant].chip} shrink-0`}>
        {notifStyles[n.icon]}
      </div>
      <div>
        <p className={`text-xs font-bold ${variantStyles[n.variant].text}`}>{n.title}</p>
        <p className={`text-[10px] ${variantStyles[n.variant].desc} mt-0.5`}>{n.description}</p>
      </div>
    </Link>
  )
}
