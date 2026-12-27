import { cn } from '@/lib/utils'

interface BrandMarkProps {
  className?: string
}

/**
 * Chitragupta monogram: a ruled ledger mark in the brand orange.
 * Inline SVG so it stays crisp at any size and matches the "Orange Ledger" theme.
 */
export function BrandMark({ className }: BrandMarkProps) {
  return (
    <span
      className={cn(
        'relative inline-grid shrink-0 place-items-center overflow-hidden rounded-[10px] bg-primary text-primary-foreground shadow-sm',
        className
      )}
      aria-hidden
    >
      <svg viewBox="0 0 32 32" fill="none" className="h-full w-full" role="img">
        <rect width="32" height="32" rx="8" className="fill-primary" />
        {/* stylised "C" ledger: a C spine with two horizontal rule lines, like an open account book */}
        <path
          d="M21.5 10.2c-1.4-1.4-3.3-2.2-5.5-2.2-4.3 0-7.5 3.2-7.5 8s3.2 8 7.5 8c2.2 0 4.1-.8 5.5-2.2"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path d="M13 14h7.5M13 18h5.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="22.5" cy="18" r="1" className="fill-current" />
      </svg>
    </span>
  )
}
