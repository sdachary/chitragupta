import { cn } from '@/lib/utils'

interface BrandMarkProps {
  className?: string
}

export function BrandMark({ className }: BrandMarkProps) {
  return (
    <span
      className={cn(
        'relative inline-grid shrink-0 place-items-center overflow-hidden rounded-[10px] bg-[#f8f6f0] shadow-sm',
        className
      )}
      aria-hidden
    >
      {/* Folded-b board mark on a permanent ivory tile (badge style — identical in both themes) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand-mark.png" alt="" className="h-full w-full object-cover" />
    </span>
  );
}