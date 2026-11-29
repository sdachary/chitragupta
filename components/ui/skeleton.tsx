import { cn } from "@/lib/utils"

/* Base skeleton with shimmer animation */
function BaseSkeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-lg bg-muted", className)}
      {...props}
    />
  )
}

/* ============================================================
   LAYOUT-MATCHED SKELETONS — per DESIGN.md §4.5
   Each skeleton matches the final component's exact layout
   ============================================================ */

/* StatCard skeleton: label bar + value bar + top rule */
export function StatCardSkeleton() {
  return (
    <div className="relative overflow-hidden rounded-md border border-[var(--border)] bg-[var(--card)] p-4">
      <div className="h-1 w-full bg-[var(--muted)] mb-2" />
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="h-[10px] w-20 bg-[var(--muted)] rounded" />
        <div className="h-[12px] w-16 bg-[var(--muted)] rounded shrink-0" />
      </div>
      <div className="h-10 w-3/4 bg-[var(--muted)] rounded" />
    </div>
  )
}

/* Chart skeleton: matches MemoizedChart (h-[220px]) */
export function ChartSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("h-[220px] w-full", className)}>
      <BaseSkeleton className="h-full w-full rounded-lg" />
    </div>
  )
}

/* Table row skeleton: matches column widths */
export function TableRowSkeleton({ columns = 5 }: { columns?: number }) {
  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
      {Array.from({ length: columns }).map((_, i) => (
        <BaseSkeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  )
}

/* Table skeleton with header + multiple rows */
export function TableSkeleton({ rows = 5, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="space-y-3">
      {/* Header row */}
      <div className="grid gap-4 bg-[var(--muted)]/50 p-3 rounded-t-lg font-medium text-xs text-[var(--muted-foreground)]"
        style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
        {Array.from({ length: columns }).map((_, i) => (
          <BaseSkeleton key={`header-${i}`} className="h-4 w-3/4" />
        ))}
      </div>
      {/* Data rows */}
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <TableRowSkeleton key={rowIdx} columns={columns} />
      ))}
    </div>
  )
}

/* Card skeleton: generic content card */
export function CardSkeleton() {
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--card)] p-5 space-y-3">
      <BaseSkeleton className="h-5 w-1/4" />
      <BaseSkeleton className="h-4 w-full" />
      <BaseSkeleton className="h-4 w-3/4" />
      <BaseSkeleton className="h-4 w-1/2" />
    </div>
  )
}

/* Attention card skeleton: matches dashboard attention card */
export function AttentionCardSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("rounded-md border border-[var(--border)] bg-[var(--card)] p-5 space-y-3", className)}>
      <BaseSkeleton className="h-5 w-1/3" />
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className="p-3 rounded-lg border space-y-1.5">
          <div className="flex gap-3">
            <BaseSkeleton className="h-8 w-8 rounded-lg shrink-0" />
            <div className="space-y-1">
              <BaseSkeleton className="h-3 w-1/2" />
              <BaseSkeleton className="h-2.5 w-3/4" />
            </div>
          </div>
        </div>
      ))}
      <BaseSkeleton className="h-10 w-full" />
    </div>
  )
}

/* Page skeleton: full dashboard loading state */
export function PageSkeleton() {
  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="space-y-1">
        <BaseSkeleton className="h-7 w-1/4" />
        <BaseSkeleton className="h-4 w-1/2" />
      </div>

      {/* Stat cards row */}
      <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <StatCardSkeleton key={i} />
        ))}
      </div>

      {/* Chart + attention cards */}
      <div className="grid gap-4 lg:grid-cols-7">
        <ChartSkeleton className="lg:col-span-4 rounded-lg" />
        <AttentionCardSkeleton className="lg:col-span-3" />
      </div>
    </div>
  )
}

/* Re-export base for custom skeletons */
export { BaseSkeleton as Skeleton }